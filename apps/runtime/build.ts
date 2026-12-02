/**
 * Bundles the router Worker into a single ES module.
 *
 * `src/app-entry.ts` is built first and embedded as a string, because it is
 * loaded into every app isolate as its own module. The control service calls
 * {@link buildRouter} at startup; run this file directly to write `dist/router.mjs`.
 */
import { mkdir } from "node:fs/promises";

async function bundle(entrypoint: string, options: Partial<Bun.BuildConfig> = {}): Promise<string> {
  const result = await Bun.build({
    entrypoints: [new URL(entrypoint, import.meta.url).pathname],
    target: "browser",
    format: "esm",
    minify: false,
    ...options,
  });
  if (!result.success) throw new AggregateError(result.logs, `Bundling ${entrypoint} failed.`);
  const [output] = result.outputs;
  if (!output) throw new Error(`Bundling ${entrypoint} produced no output.`);
  return output.text();
}

/** The router Worker as one self-contained ES module. */
export async function buildRouter(): Promise<string> {
  // `./worker.mjs` is the app's own entry module, resolved when the isolate loads.
  const appEntry: Bun.BunPlugin = {
    name: "app-entry-external",
    setup(build) {
      build.onResolve({ filter: /^\.\/worker\.mjs$/ }, ({ path }) => ({ path, external: true }));
    },
  };
  const entry = await bundle("./src/app-entry.ts", { plugins: [appEntry] });
  return bundle("./src/index.ts", {
    external: ["cloudflare:workers"],
    define: { __FLEET_ENTRY__: JSON.stringify(entry) },
  });
}

if (import.meta.main) {
  const output = new URL("./dist/router.mjs", import.meta.url).pathname;
  await mkdir(new URL("./dist/", import.meta.url).pathname, { recursive: true });
  await Bun.write(output, await buildRouter());
  console.log(`Wrote ${output}`);
}
