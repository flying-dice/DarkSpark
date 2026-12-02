/**
 * Build an example (or any app package) into a single-file Worker and publish
 * it to the control plane.
 *
 *   bun run deploy kv-counter            # examples/kv-counter
 *   bun run deploy ./path/to/app         # any directory
 *   bun run deploy kv-counter --build    # build only, write dist/worker.mjs
 *
 * The package's `darkspark` field in package.json describes the app:
 *
 *   "darkspark": {
 *     "app": "kv-counter",
 *     "resources": { "COUNTER": "kv" },       // alias → kind; resource name is the lowercased alias
 *     "services": { "GREETER": "hello" },     // alias → app name
 *     "vars": { "API_URL": "https://example.com" },   // plain env vars; secrets are set with the secrets API
 *     "crons": ["* * * * *"],
 *     "durableObjects": { "ROOMS": "Room" },           // alias → exported Durable Object class
 *     "workflows": { "ORDERS": "OrderWorkflow" },      // alias → exported WorkflowEntrypoint class
 *     "queues": { "producers": { "JOBS": "jobs" }, "consumers": { "jobs": { "maxRetries": 2, "deadLetterQueue": "jobs-dlq" } } },
 *     "loaders": ["LOADER"],                           // Dynamic Workers
 *     "specs": [{ "name": "api", "file": "openapi.json" }]   // shown in the console's API tab
 *   }
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

interface AppConfig {
  app: string;
  resources?: Record<string, "kv" | "sqlite">;
  services?: Record<string, string>;
  crons?: string[];
  vars?: Record<string, string>;
  durableObjects?: Record<string, string>;
  workflows?: Record<string, string>;
  queues?: { producers?: Record<string, string>; consumers?: Record<string, { maxRetries?: number; deadLetterQueue?: string }> };
  loaders?: string[];
  /** API documents (OpenAPI or AsyncAPI, JSON or YAML) attached to the app, relative to the package. */
  specs?: { name: string; file: string }[];
}

const api = process.env.CELLD_API ?? "http://127.0.0.1:3000";
const worker = process.env.CELLD_WORKER ?? "http://127.0.0.1:8787";
const args = process.argv.slice(2);
const buildOnly = args.includes("--build");
const target = args.find((arg) => !arg.startsWith("--"));
if (!target) {
  console.error("Usage: bun run deploy <example-name|directory> [--build]");
  process.exit(2);
}

const directory = existsSync(resolve(target)) ? resolve(target) : resolve("examples", target);
if (!existsSync(join(directory, "package.json"))) {
  console.error(`No package.json in ${directory}.`);
  process.exit(2);
}
const pkg = JSON.parse(await readFile(join(directory, "package.json"), "utf8")) as { darkspark?: AppConfig };
const config = pkg.darkspark;
if (!config?.app) {
  console.error(`${directory}/package.json needs a "darkspark": { "app": "<name>" } field.`);
  process.exit(2);
}

// `hono-openapi` is replaced by a runtime shim, and optional peer imports that
// can't be resolved are left external: both only matter when generating specs,
// never inside the Worker.
const optionalImports: Bun.BunPlugin = {
  name: "optional-imports",
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, ({ path, importer }) => {
      if (path.startsWith("cloudflare:")) return { path, external: true };
      // Specs are generated at build time (scripts/spec.ts), so ship a no-op runtime instead.
      if (path === "hono-openapi") return { path: resolve(import.meta.dir, "shims/hono-openapi.ts") };
      try {
        Bun.resolveSync(path, importer ? dirname(importer) : directory);
        return undefined;
      } catch {
        return { path, external: true };
      }
    });
  },
};

// One ES module for the whole app. `cloudflare:workers` is provided by the runtime.
const built = await Bun.build({
  entrypoints: [join(directory, "src/index.ts")],
  target: "browser",
  format: "esm",
  minify: false,
  plugins: [optionalImports],
});
if (!built.success) {
  for (const log of built.logs) console.error(log);
  process.exit(1);
}
const code = await built.outputs[0]?.text();
if (!code) throw new Error("Build produced no output.");

const files: Record<string, string> = { "worker.mjs": code };
async function collect(folder: string) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await collect(path);
    else files[`public/${relative(join(directory, "public"), path)}`] = await readFile(path, "utf8");
  }
}
if (existsSync(join(directory, "public"))) await collect(join(directory, "public"));

if (buildOnly) {
  await mkdir(join(directory, "dist"), { recursive: true });
  await Bun.write(join(directory, "dist/worker.mjs"), code);
  console.log(`Built ${config.app}: ${(code.length / 1024).toFixed(1)} KiB, ${Object.keys(files).length - 1} asset(s).`);
  process.exit(0);
}

async function call(path: string, method: string, body?: unknown, allow: number[] = []) {
  const response = await fetch(api + path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new Error(`Cannot reach the control plane at ${api}. Is it running?`);
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok && !allow.includes(response.status)) {
    throw new Error(`${method} ${path} → ${response.status}: ${(data as { error?: string }).error}`);
  }
  return data;
}

await call("/api/apps", "POST", { name: config.app });
const bindings: Record<string, string> = {};
for (const [alias, kind] of Object.entries(config.resources ?? {})) {
  const name = alias.toLowerCase().replaceAll("_", "-");
  await call(`/api/apps/${config.app}/resources`, "POST", { name, kind }, [409]);
  bindings[alias] = name;
}
const revision = (await call(`/api/apps/${config.app}/deployments`, "POST", {
  label: `${config.app} ${new Date().toISOString()}`,
  entry: "worker.mjs",
  files,
  bindings,
  services: config.services ?? {},
  crons: config.crons ?? [],
  vars: config.vars ?? {},
  durableObjects: config.durableObjects ?? {},
  workflows: config.workflows ?? {},
  queues: config.queues ?? {},
  loaders: config.loaders ?? [],
})) as { version: string };

console.log(`Deployed ${config.app} (${revision.version.slice(0, 12)})`);
for (const { name, file } of config.specs ?? []) {
  const path = join(directory, file);
  if (!existsSync(path)) {
    console.warn(`  spec ${name}: ${file} not found (run \`bun run spec ${target}\`), skipped`);
    continue;
  }
  await call(`/api/apps/${config.app}/specs/${name}`, "PUT", { content: await readFile(path, "utf8") });
  console.log(`  spec:  ${name} ← ${file}`);
}
console.log(`  path:  ${worker}/apps/${config.app}/`);
console.log(`  host:  http://${config.app}.localhost:8787/  (needs wildcard localhost resolution)`);
