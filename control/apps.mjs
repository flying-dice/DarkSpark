import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { parseCron } from "../runtime/cron.mjs";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const stateDirectory = process.env.STATE_DIR ?? "/data";
const exec = promisify(execFile);
const bucket = new URL(process.env.CELLD_BUCKET).hostname;
const namespace = "fleet-apps";
const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT, region: process.env.AWS_REGION, forcePathStyle: true, maxAttempts: 2,
});
const db = new DatabaseSync(join(stateDirectory, "apps.sqlite"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS apps (name TEXT PRIMARY KEY, active TEXT);
  CREATE TABLE IF NOT EXISTS app_keys (digest TEXT PRIMARY KEY, app TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS app_resources (app TEXT, name TEXT, kind TEXT, PRIMARY KEY(app,name));
  CREATE TABLE IF NOT EXISTS app_drafts (app TEXT PRIMARY KEY, draft TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS app_revisions (
    id TEXT PRIMARY KEY, app TEXT NOT NULL, label TEXT NOT NULL, version TEXT NOT NULL,
    createdAt TEXT NOT NULL, bundle TEXT NOT NULL
  );
`);

const digest = (data) => createHash("sha256").update(data).digest("hex");
const slug = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const modulePath = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.m?js$/;
const assetPath = /^public\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:html|css|m?js|json|svg|txt)$/;
const wasmPath = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.wasm$/;
const labels = new Set(["ASSETS", "DB", "KV", "OBJECTS", "QUEUE", "R2", "SERVICES", "WORKFLOW"]);
const isObject = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value));
const publishing = new Set();

export function scopedApp(authorization) {
  if (!/^Bearer app_[a-f0-9]{64}$/.test(authorization ?? "")) return null;
  return db.prepare("SELECT app FROM app_keys WHERE digest = ?").get(digest(authorization.slice(7)))?.app ?? null;
}

export function provision(name) {
  if (typeof name !== "string" || !slug.test(name)) throw new HttpError(400, "Use a lowercase app name with letters, digits, and internal hyphens.");
  const token = "app_" + randomBytes(32).toString("hex");
  db.prepare("INSERT OR IGNORE INTO apps (name) VALUES (?)").run(name);
  db.prepare("INSERT INTO app_keys (digest, app) VALUES (?, ?)").run(digest(token), name);
  return { name, token };
}

export function listApps(scope) {
  return scope
    ? db.prepare("SELECT * FROM apps WHERE name = ?").all(scope)
    : db.prepare("SELECT * FROM apps ORDER BY name").all();
}

function getApp(name) {
  const row = db.prepare("SELECT * FROM apps WHERE name = ?").get(name);
  if (!row) throw new HttpError(404, "App not found.");
  return row;
}

export function resources(app) {
  getApp(app);
  return db.prepare("SELECT name, kind FROM app_resources WHERE app = ? ORDER BY name").all(app);
}

export function createResource(app, { name, kind }) {
  getApp(app);
  if (typeof name !== "string" || !slug.test(name) || !["kv", "sqlite"].includes(kind)) throw new HttpError(400, "Use a lowercase resource name and kind kv or sqlite.");
  if (!db.prepare("INSERT OR IGNORE INTO app_resources VALUES (?, ?, ?)").run(app, name, kind).changes) {
    throw new HttpError(409, "Resource already exists.");
  }
  return { name, kind };
}

export function resource(app, name) {
  getApp(app);
  const row = db.prepare("SELECT name, kind FROM app_resources WHERE app = ? AND name = ?").get(app, name);
  if (!row) throw new HttpError(404, "Resource not found.");
  return row;
}

export function draft(app) {
  getApp(app);
  const row = db.prepare("SELECT draft FROM app_drafts WHERE app = ?").get(app);
  return row ? JSON.parse(row.draft) : {
    entry: "worker.mjs",
    files: { "worker.mjs": 'export default { fetch() { return new Response("Hello from celld"); } };\n' },
    compatibilityDate: "2026-01-01", bindings: {}, services: {}, wasm: {}, crons: [],
  };
}

export function saveDraft(app, input) {
  getApp(app);
  const { bundle } = project(app, { ...input, label: "Draft" }, true);
  db.prepare("INSERT INTO app_drafts VALUES (?, ?) ON CONFLICT(app) DO UPDATE SET draft=excluded.draft").run(app, JSON.stringify(bundle));
  return bundle;
}

export function history(app) {
  getApp(app);
  return db.prepare("SELECT id, app, label, version, createdAt FROM app_revisions WHERE app = ? ORDER BY rowid DESC LIMIT 50").all(app);
}

export function revision(app, id) {
  const row = db.prepare("SELECT * FROM app_revisions WHERE app = ? AND id = ?").get(app, id);
  if (!row) throw new HttpError(404, "Deployment not found.");
  return { ...row, bundle: JSON.parse(row.bundle) };
}

function project(app, input, isDraft = false) {
  const {
    label, source, entry = "worker.mjs", files = { "worker.mjs": source },
    compatibilityDate = "2026-01-01", wasm = {}, services = {}, bindings = {}, crons = [],
  } = input;
  if (typeof label !== "string" || !label.trim() || label.length > 100) throw new HttpError(400, "A revision label of 1–100 characters is required.");
  if (!isObject(files) || typeof entry !== "string" || !modulePath.test(entry)
    || entry.startsWith("public/") || !Object.hasOwn(files, entry)
    || typeof files[entry] !== "string" || (!isDraft && !files[entry].trim())
    || Object.keys(files).length > 48 || Object.entries(files).some(([name, code]) =>
      name === "__fleet-entry.mjs" || !(name.startsWith("public/") ? assetPath : modulePath).test(name)
      || typeof code !== "string")) throw new HttpError(400, "Provide a relative JS entry and up to 48 JavaScript files or public text assets.");
  if (typeof compatibilityDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(compatibilityDate)) {
    throw new HttpError(400, "Set compatibilityDate in YYYY-MM-DD format.");
  }
  if (!isObject(wasm) || Object.keys(wasm).length > 32 || Object.entries(wasm).some(([name, text]) => {
    if (!wasmPath.test(name) || typeof text !== "string") return true;
    const bytes = Buffer.from(text, "base64");
    return bytes.toString("base64") !== text || !WebAssembly.validate(bytes);
  })) throw new HttpError(400, "WASM files must have relative .wasm paths and valid base64 WebAssembly.");
  if (!isObject(services) || Object.keys(services).length > 16 || Object.entries(services).some(([alias, target]) =>
    !/^[A-Za-z][\w-]{0,47}$/.test(alias) || typeof target !== "string" || !slug.test(target))) {
    throw new HttpError(400, "Services must map aliases to app names.");
  }
  if (!isObject(bindings) || Object.keys(bindings).length > 24 || Object.keys(bindings).some((alias) =>
    !/^[A-Z][A-Z0-9_]{0,47}$/.test(alias) || labels.has(alias))) throw new HttpError(400, "Use custom uppercase resource aliases.");
  if (!Array.isArray(crons) || crons.length > 8) throw new HttpError(400, "Use up to eight cron expressions.");
  try {
    for (const cron of crons) parseCron(cron);
  } catch (error) {
    throw new HttpError(400, error.message);
  }
  const named = Object.fromEntries(Object.entries(bindings).map(([alias, item]) => {
    const name = typeof item === "string" ? item : item?.name;
    if (typeof name !== "string") throw new HttpError(400, "Each alias needs a resource name.");
    return [alias, resource(app, name)];
  }));
  const bundle = { entry, files, compatibilityDate, wasm, services, bindings: named,
    crons: [...new Set(crons.map((cron) => cron.trim().replace(/\s+/g, " ")))],
  };
  if (Buffer.byteLength(JSON.stringify(bundle)) > 4 * 1024 * 1024) throw new HttpError(413, "Project exceeds 4 MiB.");
  return { label: label.trim(), bundle };
}

export async function publishApp(app, input) {
  const existing = getApp(app);
  const { label, bundle } = project(app, input);
  if (publishing.has(app)) throw new HttpError(409, "A deployment is already in progress for this app.");
  publishing.add(app);
  const id = randomUUID();
  const version = digest(JSON.stringify(bundle)).slice(0, 24);
  const createdAt = new Date().toISOString();
  let directory;
  try {
    directory = await mkdtemp(join(tmpdir(), "celld-app-"));
    const candidate = join(directory, "candidate.mjs");
    for (const [name, source] of Object.entries(bundle.files)) {
      if (name.startsWith("public/")) continue;
      await writeFile(candidate, source);
      try {
        await exec(process.execPath, ["--check", candidate], { timeout: 5000, maxBuffer: 64 * 1024 });
      } catch {
        throw new HttpError(422, `Syntax check failed in ${name}.`);
      }
    }
    const artifact = join(directory, "app.json");
    await writeFile(artifact, JSON.stringify({ version, ...bundle }));
    const store = (key, path = artifact) => exec("celld", ["r2", "put", namespace, key, "--path", path], {
      timeout: 15_000, killSignal: "SIGKILL",
    });
    await store(`revisions/${app}/${version}`);
    const previous = db.prepare("SELECT bundle FROM app_revisions WHERE app = ? AND version = ? LIMIT 1").get(app, existing.active);
    if (bundle.crons.length || (previous && JSON.parse(previous.bundle).crons?.length)) {
      const schedule = join(directory, "schedule.json");
      await writeFile(schedule, JSON.stringify({ version, crons: bundle.crons }));
      await store(`schedules/${app}`, schedule);
    }
    await store(`active/${app}`);
    db.exec("BEGIN");
    try {
      db.prepare("INSERT INTO app_revisions VALUES (?, ?, ?, ?, ?, ?)").run(id, app, label, version, createdAt, JSON.stringify(bundle));
      db.prepare("UPDATE apps SET active = ? WHERE name = ?").run(version, app);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return { id, app, label, version, createdAt };
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(console.error);
    publishing.delete(app);
  }
}

export function rollback(app, id) {
  const { label, bundle } = revision(app, id);
  return publishApp(app, { ...bundle, label: `Rollback to ${label}`.slice(0, 100) });
}

export async function current() {
  try {
    const { Body } = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: "deploy/current.json" }), {
      abortSignal: AbortSignal.timeout(2500),
    });
    const value = JSON.parse(await Body.transformToString());
    return { version: value.version, worker: value.script_name };
  } catch (error) {
    if (error.name === "NoSuchKey") return null;
    throw error;
  }
}

export async function initialize(inspectionKey) {
  for (let attempt = 0; ; attempt++) {
    try {
      await s3.send(new HeadBucketCommand({ Bucket: bucket }), { abortSignal: AbortSignal.timeout(2500) });
      break;
    } catch (error) {
      if (error.$metadata?.httpStatusCode === 404) {
        await s3.send(new CreateBucketCommand({ Bucket: bucket }), { abortSignal: AbortSignal.timeout(5000) });
        break;
      }
      if (attempt === 29 || [401, 403].includes(error.$metadata?.httpStatusCode)) throw error;
      await delay(1000);
    }
  }

  const read = (file) => readFile(new URL(`../runtime/${file}`, import.meta.url), "utf8");
  const [resources, cron, events, router, entry] = await Promise.all([
    read("resources.js"), read("cron.mjs"), read("events.js"), read("router.js"), read("worker-entry.mjs"),
  ]);
  const script = [resources, cron.replaceAll("export function ", "function "), events,
    `const fleetWorkerEntrypoint = ${JSON.stringify(entry)};`, router,
  ].join("\n");
  const name = "checkout-demo";
  const config = {
    name, main: "router.mjs", no_bundle: true, compatibility_date: "2026-01-01",
    vars: { FLEET_INSPECT_TOKEN: inspectionKey },
    worker_loaders: [{ binding: "APP_LOADER" }],
    r2_buckets: [
      { binding: "APP_BUNDLES", bucket_name: namespace },
      { binding: "APP_OBJECTS", bucket_name: "fleet-app-data" },
    ],
    durable_objects: { bindings: [{ name: "APP_STORAGE", class_name: "FleetAppStorage" }] },
    migrations: [{ tag: "app-storage-v1", new_sqlite_classes: ["FleetAppStorage"] }],
    triggers: { crons: ["* * * * *"] },
    queues: {
      producers: [{ binding: "FLEET_QUEUE", queue: "fleet-app-events" }],
      consumers: [{ queue: "fleet-app-events", max_batch_size: 10, max_batch_timeout: 1,
        max_retries: 3, dead_letter_queue: "fleet-app-dead-letter" }],
    },
    workflows: [{ binding: "FLEET_WORKFLOW", name: "fleet-app-workflow", class_name: "FleetWorkflow" }],
    services: [{ binding: "FLEET_EVENT_DISPATCH", service: name, entrypoint: "FleetEventDispatch" }],
  };
  const directory = await mkdtemp(join(tmpdir(), "celld-router-"));
  try {
    await writeFile(join(directory, "router.mjs"), script);
    await writeFile(join(directory, "wrangler.json"), JSON.stringify(config));
    const options = { timeout: 45_000, killSignal: "SIGKILL", maxBuffer: 256 * 1024 };
    const dryRun = await exec("celld", ["deploy", directory, "--json", "--dry-run"], options);
    if ((await current())?.version !== JSON.parse(dryRun.stdout).version) {
      await exec("celld", ["deploy", directory, "--json"], options);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
