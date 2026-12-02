/**
 * Generate an OpenAPI document from an app package's Hono app and write it to
 * `openapi.json`. The app must export `app` from `src/app.ts`, and that module
 * must be importable under Bun (no `cloudflare:workers` imports).
 *
 *   bun run spec kv-counter      # examples/kv-counter/openapi.json
 *
 * Specs are attached explicitly: list the file under `darkspark.specs` in
 * package.json and `bun run deploy` uploads it.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { generateSpecs } from "hono-openapi";

const target = process.argv[2];
if (!target) {
  console.error("Usage: bun run spec <example-name|directory>");
  process.exit(2);
}
const directory = existsSync(resolve(target)) ? resolve(target) : resolve("examples", target);
const pkg = JSON.parse(await readFile(join(directory, "package.json"), "utf8")) as {
  description?: string;
  version?: string;
  darkspark?: { app?: string };
};
const { app } = await import(join(directory, "src/app.ts"));
const title = pkg.darkspark?.app ?? target;
const spec = await generateSpecs(app, {
  documentation: { info: { title, version: pkg.version ?? "1.0.0", description: pkg.description } },
});
await Bun.write(join(directory, "openapi.json"), `${JSON.stringify(spec, null, 2)}\n`);
console.log(`Wrote ${title}/openapi.json (${Object.keys(spec.paths ?? {}).length} path(s)).`);
