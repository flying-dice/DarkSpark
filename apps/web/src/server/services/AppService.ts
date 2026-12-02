import { CreateBucketCommand, GetObjectCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { Database } from "bun:sqlite";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { config } from "../config.ts";
import { HttpError } from "../errors.ts";
import { buildRouter } from "@darkspark/runtime/build";
import { parseCron } from "@darkspark/runtime/cron";

const exec = promisify(execFile);
const namespace = "fleet-apps";

const digest = (data: string) => createHash("sha256").update(data).digest("hex");
export const slug = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const modulePath = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.m?js$/;
const assetPath = /^public\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:html|css|m?js|json|svg|txt)$/;
const wasmPath = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.wasm$/;
const reservedAliases = new Set(["ASSETS", "DB", "KV", "OBJECTS", "QUEUE", "R2", "SERVICES", "WORKFLOW"]);
const envName = /^[A-Za-z_][A-Za-z0-9_]{0,47}$/;
const maxEnvValue = 4096;
const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

export type ResourceKind = "kv" | "sqlite";
export interface Resource { name: string; kind: ResourceKind }
export interface Bundle {
  entry: string;
  files: Record<string, string>;
  compatibilityDate: string;
  wasm: Record<string, string>;
  services: Record<string, string>;
  bindings: Record<string, Resource>;
  crons: string[];
  /** Plain-text environment variables, visible in the console. */
  vars: Record<string, string>;
  /** Durable Object namespace bindings: alias → exported class. */
  durableObjects: Record<string, string>;
  /** Workflow bindings: alias → exported WorkflowEntrypoint class. */
  workflows: Record<string, string>;
  /** Named queues private to the app. */
  queues: QueueConfig;
  /** Worker Loader (Dynamic Workers) binding aliases. */
  loaders: string[];
}
export interface QueueConfig {
  producers: Record<string, string>;
  consumers: Record<string, { maxRetries?: number; deadLetterQueue?: string }>;
}
/** What a client may send; the service validates and normalises it into a {@link Bundle}. */
export type ProjectInput = Record<string, unknown>;
export interface Entities {
  app: string;
  version: string | null;
  label: string | null;
  deployedAt: string | null;
  compatibilityDate: string | null;
  /** `name: null` is the app's default KV or database (`env.KV`, `env.DB`). */
  storage: { kind: ResourceKind; name: string | null; aliases: string[] }[];
  services: Record<string, string>;
  crons: string[];
  assets: string[];
  modules: string[];
  wasm: string[];
  vars: string[];
  secrets: string[];
  durableObjects: Record<string, string>;
  workflows: Record<string, string>;
  queues: QueueConfig;
  loaders: string[];
}
export type SpecKind = "openapi" | "asyncapi";
export interface SpecInfo { name: string; kind: SpecKind; title: string; version: string; updatedAt: string }

export interface ProjectSummary {
  name: string;
  version: string | null;
  label: string | null;
  deployedAt: string | null;
  /** Named resources only; every project also has a default KV and database. */
  storage: { kv: number; sqlite: number };
  services: string[];
  crons: number;
  assets: number;
  modules: number;
  wasm: number;
  specs: { name: string; kind: SpecKind; title: string }[];
}

export interface AppRow { name: string; active: string | null }
export interface Revision { id: string; app: string; label: string; version: string; createdAt: string }

/**
 * Apps, drafts, named resources and revisions (SQLite state), plus
 * publishing to celld through the `celld` CLI and the S3 bucket.
 *
 * The database and S3 client open on first use so importing the app (for
 * OpenAPI generation, for instance) needs no environment.
 */
export class AppService {
  #db?: Database;
  #s3?: S3Client;
  readonly #publishing = new Set<string>();
  readonly #javascript = new Bun.Transpiler({ loader: "js", target: "browser" });

  get #bucket() {
    return new URL(process.env.CELLD_BUCKET ?? "").hostname;
  }

  get s3() {
    return (this.#s3 ??= new S3Client({
      endpoint: process.env.S3_ENDPOINT, region: process.env.AWS_REGION, forcePathStyle: true, maxAttempts: 2,
    }));
  }

  get db() {
    if (!this.#db) {
      const db = new Database(join(config.stateDir, "apps.sqlite"));
      db.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS apps (name TEXT PRIMARY KEY, active TEXT);
        CREATE TABLE IF NOT EXISTS app_resources (app TEXT, name TEXT, kind TEXT, PRIMARY KEY(app,name));
        CREATE TABLE IF NOT EXISTS app_drafts (app TEXT PRIMARY KEY, draft TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS app_secrets (
          app TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, updatedAt TEXT NOT NULL, PRIMARY KEY(app, name)
        );
        CREATE TABLE IF NOT EXISTS app_specs (
          app TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
          version TEXT NOT NULL, document TEXT NOT NULL, updatedAt TEXT NOT NULL, PRIMARY KEY(app, name)
        );
        CREATE TABLE IF NOT EXISTS app_revisions (
          id TEXT PRIMARY KEY, app TEXT NOT NULL, label TEXT NOT NULL, version TEXT NOT NULL,
          createdAt TEXT NOT NULL, bundle TEXT NOT NULL
        );
      `);
      this.#db = db;
    }
    return this.#db;
  }

  provision(name: unknown): { name: string } {
    if (typeof name !== "string" || !slug.test(name)) {
      throw new HttpError(400, "Use a lowercase app name with letters, digits, and internal hyphens.");
    }
    this.db.prepare("INSERT OR IGNORE INTO apps (name) VALUES (?)").run(name);
    return { name };
  }

  list(): AppRow[] {
    return this.db.prepare("SELECT * FROM apps ORDER BY name").all() as AppRow[];
  }

  #get(name: string): AppRow {
    const row = this.db.prepare("SELECT * FROM apps WHERE name = ?").get(name) as AppRow | null;
    if (!row) throw new HttpError(404, "App not found.");
    return row;
  }

  resources(app: string): Resource[] {
    this.#get(app);
    return this.db.prepare("SELECT name, kind FROM app_resources WHERE app = ? ORDER BY name").all(app) as Resource[];
  }

  createResource(app: string, { name, kind }: { name?: unknown; kind?: unknown }): Resource {
    this.#get(app);
    if (typeof name !== "string" || !slug.test(name) || (kind !== "kv" && kind !== "sqlite")) {
      throw new HttpError(400, "Use a lowercase resource name and kind kv or sqlite.");
    }
    if (!this.db.prepare("INSERT OR IGNORE INTO app_resources VALUES (?, ?, ?)").run(app, name, kind).changes) {
      throw new HttpError(409, "Resource already exists.");
    }
    return { name, kind };
  }

  resource(app: string, name: string): Resource {
    this.#get(app);
    const row = this.db.prepare("SELECT name, kind FROM app_resources WHERE app = ? AND name = ?").get(app, name) as Resource | null;
    if (!row) throw new HttpError(404, "Resource not found.");
    return row;
  }

  /**
   * The saved draft. With nothing saved it's the active revision, so editing
   * and deploying never silently replaces a live app with the starter template;
   * a project that was never deployed starts from the template.
   */
  draft(app: string): Record<string, unknown> {
    const { active } = this.#get(app);
    const row = this.db.prepare("SELECT draft FROM app_drafts WHERE app = ?").get(app) as { draft: string } | null;
    if (row) return JSON.parse(row.draft);
    const revision = active
      ? (this.db.prepare("SELECT bundle FROM app_revisions WHERE app = ? AND version = ? ORDER BY rowid DESC LIMIT 1")
        .get(app, active) as { bundle: string } | null)
      : null;
    return revision ? JSON.parse(revision.bundle) : {
      entry: "worker.mjs",
      files: { "worker.mjs": 'export default { fetch() { return new Response("Hello from celld"); } };\n' },
      compatibilityDate: "2026-01-01", bindings: {}, services: {}, wasm: {}, crons: [], vars: {},
      durableObjects: {}, workflows: {}, queues: { producers: {}, consumers: {} }, loaders: [],
    };
  }

  saveDraft(app: string, input: ProjectInput): Bundle {
    this.#get(app);
    const { bundle } = this.#project(app, { ...input, label: "Draft" }, true);
    this.db.prepare("INSERT INTO app_drafts VALUES (?, ?) ON CONFLICT(app) DO UPDATE SET draft=excluded.draft")
      .run(app, JSON.stringify(bundle));
    return bundle;
  }

  history(app: string): Revision[] {
    this.#get(app);
    return this.db.prepare(
      "SELECT id, app, label, version, createdAt FROM app_revisions WHERE app = ? ORDER BY rowid DESC LIMIT 50",
    ).all(app) as Revision[];
  }

  revision(app: string, id: string): Revision & { bundle: Bundle } {
    const row = this.db.prepare("SELECT * FROM app_revisions WHERE app = ? AND id = ?").get(app, id) as
      (Revision & { bundle: string }) | null;
    if (!row) throw new HttpError(404, "Deployment not found.");
    return { ...row, bundle: JSON.parse(row.bundle) };
  }

  /** What the app's active revision declares, plus the storage it can reach. */
  entities(app: string): Entities {
    const { active } = this.#get(app);
    const row = active
      ? (this.db.prepare("SELECT label, createdAt, bundle FROM app_revisions WHERE app = ? AND version = ? ORDER BY rowid DESC LIMIT 1")
        .get(app, active) as { label: string; createdAt: string; bundle: string } | null)
      : null;
    const bundle = row ? (JSON.parse(row.bundle) as Bundle) : null;
    const aliases = (name: string, kind: ResourceKind) =>
      Object.entries(bundle?.bindings ?? {}).filter(([, item]) => item.name === name && item.kind === kind).map(([alias]) => alias);
    const files = Object.keys(bundle?.files ?? {});
    return {
      app,
      version: active,
      label: row?.label ?? null,
      deployedAt: row?.createdAt ?? null,
      compatibilityDate: bundle?.compatibilityDate ?? null,
      storage: [
        { kind: "kv", name: null, aliases: ["KV"] },
        { kind: "sqlite", name: null, aliases: ["DB"] },
        ...this.resources(app).map(({ name, kind }) => ({ kind, name, aliases: aliases(name, kind) })),
      ],
      services: bundle?.services ?? {},
      crons: bundle?.crons ?? [],
      assets: files.filter((name) => name.startsWith("public/")).map((name) => name.slice("public/".length)),
      modules: files.filter((name) => !name.startsWith("public/")),
      wasm: Object.keys(bundle?.wasm ?? {}),
      vars: Object.keys(bundle?.vars ?? {}),
      secrets: this.secrets(app).map(({ name }) => name),
      durableObjects: bundle?.durableObjects ?? {},
      workflows: bundle?.workflows ?? {},
      queues: { producers: bundle?.queues?.producers ?? {}, consumers: bundle?.queues?.consumers ?? {} },
      loaders: bundle?.loaders ?? [],
    };
  }

  /** One summary per app, for the console's landing page. */
  summaries(): ProjectSummary[] {
    return this.list().map(({ name, active }) => {
      const row = active
        ? (this.db.prepare("SELECT label, createdAt, bundle FROM app_revisions WHERE app = ? AND version = ? ORDER BY rowid DESC LIMIT 1")
          .get(name, active) as { label: string; createdAt: string; bundle: string } | null)
        : null;
      const bundle = row ? (JSON.parse(row.bundle) as Bundle) : null;
      const files = Object.keys(bundle?.files ?? {});
      const resources = this.db.prepare("SELECT kind, COUNT(*) AS n FROM app_resources WHERE app = ? GROUP BY kind")
        .all(name) as { kind: ResourceKind; n: number }[];
      return {
        name,
        version: active,
        label: row?.label ?? null,
        deployedAt: row?.createdAt ?? null,
        storage: {
          kv: resources.find((r) => r.kind === "kv")?.n ?? 0,
          sqlite: resources.find((r) => r.kind === "sqlite")?.n ?? 0,
        },
        services: Object.values(bundle?.services ?? {}),
        crons: bundle?.crons?.length ?? 0,
        assets: files.filter((file) => file.startsWith("public/")).length,
        modules: files.filter((file) => !file.startsWith("public/")).length,
        wasm: Object.keys(bundle?.wasm ?? {}).length,
        specs: this.specs(name).map(({ name: specName, kind, title }) => ({ name: specName, kind, title })),
      };
    });
  }

  specs(app: string): SpecInfo[] {
    this.#get(app);
    return this.db.prepare("SELECT name, kind, title, version, updatedAt FROM app_specs WHERE app = ? ORDER BY name")
      .all(app) as SpecInfo[];
  }

  spec(app: string, name: string): SpecInfo & { document: Record<string, unknown> } {
    this.#get(app);
    const row = this.db.prepare("SELECT name, kind, title, version, updatedAt, document FROM app_specs WHERE app = ? AND name = ?")
      .get(app, name) as (SpecInfo & { document: string }) | null;
    if (!row) throw new HttpError(404, "Spec not found.");
    return { ...row, document: JSON.parse(row.document) };
  }

  /**
   * Attach an API description to an app: an OpenAPI 3.x or AsyncAPI 2/3
   * document as JSON, YAML, or an object. Stored as JSON; replaces any spec
   * with the same name.
   */
  setSpec(app: string, name: string, input: { kind?: unknown; content?: unknown }): { info: SpecInfo; created: boolean } {
    this.#get(app);
    if (!slug.test(name)) throw new HttpError(400, "Use a lowercase spec name with letters, digits, and internal hyphens.");
    let document = input.content;
    if (typeof document === "string") {
      try {
        document = document.trimStart().startsWith("{") ? JSON.parse(document) : Bun.YAML.parse(document);
      } catch {
        throw new HttpError(400, "Spec content must be valid JSON or YAML.");
      }
    }
    if (!isObject(document)) throw new HttpError(400, "Spec content must be a JSON or YAML object.");
    const openapi = typeof document.openapi === "string" && /^3\./.test(document.openapi);
    const asyncapi = typeof document.asyncapi === "string" && /^[23]\./.test(document.asyncapi);
    const kind: SpecKind | null = openapi ? "openapi" : asyncapi ? "asyncapi" : null;
    if (!kind) throw new HttpError(400, "Not an OpenAPI 3.x or AsyncAPI 2/3 document.");
    if (input.kind !== undefined && input.kind !== kind) throw new HttpError(400, `The document is ${kind}, not ${String(input.kind)}.`);
    const json = JSON.stringify(document);
    if (Buffer.byteLength(json) > 1024 * 1024) throw new HttpError(413, "Spec exceeds 1 MiB.");
    const exists = Boolean(this.db.prepare("SELECT 1 FROM app_specs WHERE app = ? AND name = ?").get(app, name));
    if (!exists && this.specs(app).length >= 8) throw new HttpError(409, "An app can have up to eight specs.");
    const info = isObject(document.info) ? document.info : {};
    const row: SpecInfo = {
      name, kind,
      title: typeof info.title === "string" && info.title ? info.title.slice(0, 120) : name,
      version: typeof info.version === "string" ? info.version.slice(0, 40) : "",
      updatedAt: new Date().toISOString(),
    };
    this.db.prepare(`INSERT INTO app_specs (app, name, kind, title, version, document, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(app, name) DO UPDATE SET kind=excluded.kind, title=excluded.title, version=excluded.version,
      document=excluded.document, updatedAt=excluded.updatedAt`)
      .run(app, name, row.kind, row.title, row.version, json, row.updatedAt);
    return { info: row, created: !exists };
  }

  removeSpec(app: string, name: string): void {
    this.spec(app, name);
    this.db.prepare("DELETE FROM app_specs WHERE app = ? AND name = ?").run(app, name);
  }

  #project(app: string, input: ProjectInput, isDraft = false): { label: string; bundle: Bundle } {
    const {
      label, source, entry = "worker.mjs", files = { "worker.mjs": source },
      compatibilityDate = "2026-01-01", wasm = {}, services = {}, bindings = {}, crons = [], vars = {},
      durableObjects = {}, workflows = {}, queues = {}, loaders = [],
    } = input;
    if (typeof label !== "string" || !label.trim() || label.length > 100) {
      throw new HttpError(400, "A revision label of 1–100 characters is required.");
    }
    if (!isObject(files) || typeof entry !== "string" || !modulePath.test(entry)
      || entry.startsWith("public/") || !Object.hasOwn(files, entry)
      || typeof files[entry] !== "string" || (!isDraft && !(files[entry] as string).trim())
      || Object.keys(files).length > 48 || Object.entries(files).some(([name, code]) =>
        name === "__fleet-entry.mjs" || !(name.startsWith("public/") ? assetPath : modulePath).test(name)
        || typeof code !== "string")) {
      throw new HttpError(400, "Provide a relative JS entry and up to 48 JavaScript files or public text assets.");
    }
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
      !/^[A-Z][A-Z0-9_]{0,47}$/.test(alias) || reservedAliases.has(alias))) {
      throw new HttpError(400, "Use custom uppercase resource aliases.");
    }
    const platform = this.#platform({ durableObjects, workflows, queues, loaders });
    const taken = new Set([
      ...Object.keys(isObject(bindings) ? bindings : {}), ...Object.keys(platform.durableObjects),
      ...Object.keys(platform.workflows), ...Object.keys(platform.queues.producers), ...platform.loaders,
    ]);
    if (taken.size !== Object.keys(isObject(bindings) ? bindings : {}).length + Object.keys(platform.durableObjects).length
      + Object.keys(platform.workflows).length + Object.keys(platform.queues.producers).length + platform.loaders.length) {
      throw new HttpError(400, "Each binding alias can be used only once.");
    }
    const secretNames = new Set(this.secrets(app).map(({ name }) => name));
    if (!isObject(vars) || Object.keys(vars).length > 64 || Object.entries(vars).some(([name, value]) =>
      !envName.test(name) || reservedAliases.has(name) || name.startsWith("__fleet") || taken.has(name)
      || secretNames.has(name) || typeof value !== "string" || value.length > maxEnvValue)) {
      throw new HttpError(400, `Variables need names like API_URL (not bindings or secrets) and string values up to ${maxEnvValue} characters.`);
    }
    if (!Array.isArray(crons) || crons.length > 8) throw new HttpError(400, "Use up to eight cron expressions.");
    try {
      for (const cron of crons) parseCron(cron);
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    const named = Object.fromEntries(Object.entries(bindings).map(([alias, item]) => {
      const name = typeof item === "string" ? item : (item as { name?: unknown } | null)?.name;
      if (typeof name !== "string") throw new HttpError(400, "Each alias needs a resource name.");
      return [alias, this.resource(app, name)];
    }));
    const bundle: Bundle = {
      entry, files: files as Record<string, string>, compatibilityDate,
      wasm: wasm as Record<string, string>, services: services as Record<string, string>, bindings: named,
      crons: [...new Set((crons as string[]).map((cron) => cron.trim().replace(/\s+/g, " ")))],
      vars: vars as Record<string, string>,
      ...platform,
    };
    if (Buffer.byteLength(JSON.stringify(bundle)) > 4 * 1024 * 1024) throw new HttpError(413, "Project exceeds 4 MiB.");
    return { label: label.trim(), bundle };
  }

  /** Validates the Durable Object, workflow, queue and loader bindings of a project. */
  #platform(input: { durableObjects: unknown; workflows: unknown; queues: unknown; loaders: unknown }) {
    const alias = /^[A-Z][A-Z0-9_]{0,47}$/;
    const className = /^[A-Za-z_$][\w$]{0,63}$/;
    const classMap = (value: unknown, label: string, limit: number) => {
      if (!isObject(value) || Object.keys(value).length > limit || Object.entries(value).some(([name, target]) =>
        !alias.test(name) || reservedAliases.has(name) || typeof target !== "string" || !className.test(target))) {
        throw new HttpError(400, `${label} must map uppercase aliases to exported class names (up to ${limit}).`);
      }
      return value as Record<string, string>;
    };
    const durableObjects = classMap(input.durableObjects, "Durable Object bindings", 16);
    const workflows = classMap(input.workflows, "Workflow bindings", 8);
    const queues = isObject(input.queues) ? input.queues : null;
    const producers = queues?.producers ?? {};
    const consumers = queues?.consumers ?? {};
    if (!queues || !isObject(producers) || !isObject(consumers) || Object.keys(producers).length > 16 || Object.keys(consumers).length > 16
      || Object.entries(producers).some(([name, queue]) => !alias.test(name) || reservedAliases.has(name) || typeof queue !== "string" || !slug.test(queue))
      || Object.entries(consumers).some(([queue, settings]) => !slug.test(queue) || queue === "default" || !isObject(settings)
        || (settings.maxRetries !== undefined && (!Number.isInteger(settings.maxRetries) || (settings.maxRetries as number) < 0 || (settings.maxRetries as number) > 50))
        || (settings.deadLetterQueue !== undefined && (typeof settings.deadLetterQueue !== "string" || !slug.test(settings.deadLetterQueue)
          || settings.deadLetterQueue === queue))
        || Object.keys(settings).some((key) => key !== "maxRetries" && key !== "deadLetterQueue"))) {
      throw new HttpError(400, "Queues need { producers: { ALIAS: queue-name }, consumers: { queue-name: { maxRetries?, deadLetterQueue? } } }.");
    }
    if (!Array.isArray(input.loaders) || input.loaders.length > 4
      || input.loaders.some((name) => typeof name !== "string" || !alias.test(name) || reservedAliases.has(name))) {
      throw new HttpError(400, "Worker Loader bindings are up to four uppercase aliases.");
    }
    return {
      durableObjects, workflows,
      queues: { producers: producers as Record<string, string>, consumers: consumers as QueueConfig["consumers"] },
      loaders: [...new Set(input.loaders as string[])],
    };
  }

  async publish(app: string, input: ProjectInput): Promise<Revision> {
    const existing = this.#get(app);
    const { label, bundle } = this.#project(app, input);
    if (this.#publishing.has(app)) throw new HttpError(409, "A deployment is already in progress for this app.");
    this.#publishing.add(app);
    const id = randomUUID();
    const secrets = Object.fromEntries(
      (this.db.prepare("SELECT name, value FROM app_secrets WHERE app = ? ORDER BY name").all(app) as { name: string; value: string }[])
        .map(({ name, value }) => [name, value]));
    // The version covers the secrets' names and timestamps, never their values.
    const secretsRev = JSON.stringify(this.secrets(app));
    const version = digest(JSON.stringify(bundle) + secretsRev).slice(0, 24);
    const createdAt = new Date().toISOString();
    let directory: string | undefined;
    try {
      directory = await mkdtemp(join(tmpdir(), "celld-app-"));
      for (const [name, source] of Object.entries(bundle.files)) {
        if (name.startsWith("public/")) continue;
        try {
          this.#javascript.transformSync(source);
        } catch {
          throw new HttpError(422, `Syntax check failed in ${name}.`);
        }
      }
      const artifact = join(directory, "app.json");
      await writeFile(artifact, JSON.stringify({ version, ...bundle, secrets }));
      const store = (key: string, path = artifact) => exec("celld", ["r2", "put", namespace, key, "--path", path], {
        timeout: 15_000, killSignal: "SIGKILL",
      });
      await store(`revisions/${app}/${version}`);
      const previous = this.db.prepare("SELECT bundle FROM app_revisions WHERE app = ? AND version = ? LIMIT 1")
        .get(app, existing.active) as { bundle: string } | null;
      if (bundle.crons.length || (previous && (JSON.parse(previous.bundle) as Bundle).crons?.length)) {
        const schedule = join(directory, "schedule.json");
        await writeFile(schedule, JSON.stringify({ version, crons: bundle.crons }));
        await store(`schedules/${app}`, schedule);
      }
      await store(`active/${app}`);
      this.db.exec("BEGIN");
      try {
        this.db.prepare("INSERT INTO app_revisions VALUES (?, ?, ?, ?, ?, ?)")
          .run(id, app, label, version, createdAt, JSON.stringify(bundle));
        this.db.prepare("UPDATE apps SET active = ? WHERE name = ?").run(version, app);
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
      return { id, app, label, version, createdAt };
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true }).catch(console.error);
      this.#publishing.delete(app);
    }
  }

  /** Secret names and when they last changed. Values are write-only. */
  secrets(app: string): { name: string; updatedAt: string }[] {
    this.#get(app);
    return this.db.prepare("SELECT name, updatedAt FROM app_secrets WHERE app = ? ORDER BY name").all(app) as
      { name: string; updatedAt: string }[];
  }

  /** Set a secret and, like Cloudflare, roll the active revision so it takes effect. */
  async setSecret(app: string, name: string, value: unknown): Promise<{ name: string; updatedAt: string }> {
    const { active } = this.#get(app);
    if (!envName.test(name) || reservedAliases.has(name) || name.startsWith("__fleet")) {
      throw new HttpError(400, "Use a secret name like API_KEY that is not a binding name.");
    }
    if (typeof value !== "string" || !value || value.length > maxEnvValue) {
      throw new HttpError(400, `A secret value of 1–${maxEnvValue} characters is required.`);
    }
    const current = active ? this.#activeBundle(app, active) : null;
    if (current && [current.vars, current.bindings, current.durableObjects, current.workflows, current.queues.producers]
      .some((map) => name in map) || current?.loaders.includes(name)) {
      throw new HttpError(409, "That name is already a variable or binding.");
    }
    const updatedAt = new Date().toISOString();
    this.db.prepare(`INSERT INTO app_secrets VALUES (?, ?, ?, ?)
      ON CONFLICT(app, name) DO UPDATE SET value=excluded.value, updatedAt=excluded.updatedAt`).run(app, name, value, updatedAt);
    await this.#republish(app, active, `Set secret ${name}`);
    return { name, updatedAt };
  }

  async deleteSecret(app: string, name: string): Promise<void> {
    const { active } = this.#get(app);
    if (!this.db.prepare("DELETE FROM app_secrets WHERE app = ? AND name = ?").run(app, name).changes) {
      throw new HttpError(404, "Secret not found.");
    }
    await this.#republish(app, active, `Delete secret ${name}`);
  }

  #activeBundle(app: string, version: string): Bundle | null {
    const row = this.db.prepare("SELECT bundle FROM app_revisions WHERE app = ? AND version = ? ORDER BY rowid DESC LIMIT 1")
      .get(app, version) as { bundle: string } | null;
    const bundle = row ? (JSON.parse(row.bundle) as Bundle) : null;
    return bundle && {
      ...bundle, vars: bundle.vars ?? {}, durableObjects: bundle.durableObjects ?? {}, workflows: bundle.workflows ?? {},
      queues: { producers: bundle.queues?.producers ?? {}, consumers: bundle.queues?.consumers ?? {} }, loaders: bundle.loaders ?? [],
    };
  }

  async #republish(app: string, active: string | null, label: string) {
    const bundle = active ? this.#activeBundle(app, active) : null;
    if (bundle) await this.publish(app, { ...bundle, label });
  }

  rollback(app: string, id: string): Promise<Revision> {
    const { label, bundle } = this.revision(app, id);
    return this.publish(app, { ...bundle, label: `Rollback to ${label}`.slice(0, 100) });
  }

  /** The router revision currently deployed to celld, or null before first deploy. */
  async current(): Promise<{ version: string; worker: string } | null> {
    try {
      const { Body } = await this.s3.send(new GetObjectCommand({ Bucket: this.#bucket, Key: "deploy/current.json" }), {
        abortSignal: AbortSignal.timeout(2500),
      });
      const value = JSON.parse((await Body?.transformToString()) ?? "{}");
      return { version: value.version, worker: value.script_name };
    } catch (error) {
      if ((error as Error).name === "NoSuchKey") return null;
      throw error;
    }
  }

  /** Create the bucket if needed and deploy the router Worker to celld. */
  async initialize(): Promise<void> {
    const bucket = this.#bucket;
    for (let attempt = 0; ; attempt++) {
      try {
        await this.s3.send(new HeadBucketCommand({ Bucket: bucket }), { abortSignal: AbortSignal.timeout(2500) });
        break;
      } catch (error) {
        const code = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
        if (code === 404) {
          await this.s3.send(new CreateBucketCommand({ Bucket: bucket }), { abortSignal: AbortSignal.timeout(5000) });
          break;
        }
        if (attempt === 29 || code === 401 || code === 403) throw error;
        await delay(1000);
      }
    }

    const script = await buildRouter();
    const name = "checkout-demo";
    const workerConfig = {
      name, main: "router.mjs", no_bundle: true, compatibility_date: "2026-01-01",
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
          max_retries: 100, dead_letter_queue: "fleet-app-dead-letter" }],
      },
      workflows: [
        { binding: "FLEET_WORKFLOW", name: "fleet-app-workflow", class_name: "FleetWorkflow" },
        { binding: "FLEET_APP_WORKFLOW", name: "fleet-app-entrypoint-workflow", class_name: "FleetAppWorkflow" },
      ],
      services: [{ binding: "FLEET_EVENT_DISPATCH", service: name, entrypoint: "FleetEventDispatch" }],
    };
    const directory = await mkdtemp(join(tmpdir(), "celld-router-"));
    try {
      await writeFile(join(directory, "router.mjs"), script);
      await writeFile(join(directory, "wrangler.json"), JSON.stringify(workerConfig));
      const options = { timeout: 45_000, killSignal: "SIGKILL" as const, maxBuffer: 256 * 1024 };
      const dryRun = await exec("celld", ["deploy", directory, "--json", "--dry-run"], options);
      if ((await this.current())?.version !== JSON.parse(dryRun.stdout).version) {
        await exec("celld", ["deploy", directory, "--json"], options);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
