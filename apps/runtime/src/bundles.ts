import type { Bundle, Ctx, Env, WireResponse, WorkerStub } from "./types.ts";

/** Compiled `app-entry.ts`, injected at build time; loaded into every app isolate. */
declare const __FLEET_ENTRY__: string;
const fleetWorkerEntrypoint = __FLEET_ENTRY__;

const assetTypes: Record<string, string> = {
  html: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript",
  json: "application/json", svg: "image/svg+xml", txt: "text/plain",
};

/** An app's active revision, or a specific `version`; null when none is deployed. */
export async function readBundle(env: Env, app: string, version?: string | null): Promise<Bundle | null> {
  const artifact = await env.APP_BUNDLES.get(version ? `revisions/${app}/${version}` : `active/${app}`);
  return artifact ? artifact.json<Bundle>() : null;
}

export async function encodeResponse(response: Response): Promise<WireResponse> {
  return {
    status: response.status,
    headers: [...response.headers],
    body: response.body ? await response.arrayBuffer() : null,
  };
}

/** A static asset under `public/`, or null when the path isn't one. */
export function readAsset(files: Record<string, string> | undefined, path: string, method: string) {
  if (!files || !["GET", "HEAD"].includes(method)) return null;
  const name = `public${path.endsWith("/") ? `${path}index.html` : path}`;
  if (!Object.hasOwn(files, name)) return null;
  const type = assetTypes[name.split(".").at(-1) ?? ""];
  return type ? { body: method === "HEAD" ? null : (files[name] as string), contentType: `${type}; charset=utf-8` } : null;
}

export function dispatchApp(
  env: Env, ctx: Ctx, app: string, bundle: Bundle, chain: string[] = [app], entrypoint?: string,
): WorkerStub {
  const resources = ctx.exports.FleetAppResources?.({
    props: {
      app, chain, version: bundle.version, services: bundle.services ?? {}, bindings: bundle.bindings ?? {},
      workflows: bundle.workflows ?? {}, queues: queueNames(bundle),
    },
  });
  return loadWorker(env, app, bundle, resources, chain).getEntrypoint(entrypoint);
}

export function loadWorker(env: Env, app: string, bundle: Bundle, resources?: unknown, chain?: string[]) {
  const { version, files, entry, compatibilityDate, wasm, bindings, vars, secrets, durableObjects, workflows, queues, loaders } = bundle;
  const platform = { durableObjects, workflows, queues: { producers: queues?.producers }, loaders };
  return env.APP_LOADER.get(`${app}:${version}:${chain?.join("/") ?? "facet"}`, () => ({
    compatibilityDate,
    mainModule: resources ? "__fleet-entry.mjs" : entry,
    modules: {
      ...Object.fromEntries(Object.entries(files).filter(([name]) => !name.startsWith("public/"))),
      ...(resources ? { "__fleet-entry.mjs": fleetWorkerEntrypoint.replace('"./worker.mjs"', JSON.stringify(`./${entry}`)) } : {}),
      ...Object.fromEntries(Object.entries(wasm).map(([name, bytes]) =>
        [name, { wasm: Uint8Array.from(atob(bytes), (character) => character.charCodeAt(0)) }])),
    },
    // Durable Object facets get the app's variables and secrets but no brokered bindings.
    env: resources
      ? { __fleetResources: resources, __fleetBindings: bindings, __fleetVars: { ...vars, ...secrets }, __fleetPlatform: platform }
      : { ...vars, ...secrets },
    globalOutbound: null,
    limits: { cpuMs: 100, subRequests: 32 },
  }));
}

/** The workflow instance ID used inside celld for an app's own workflow ID. */
export function workflowKey(app: string, id: unknown): string {
  if (typeof id !== "string" || !/^[\w-]{1,40}$/.test(id)) throw new TypeError("Invalid workflow ID.");
  return `${app.length}-${app}-${id}`;
}

/** Record activity stats for an app; never fails the caller. */
export async function record(env: Env, app: string, counters: Record<string, number>, times: Record<string, number> = {}) {
  try {
    await env.APP_STORAGE.getByName(`${app}:meta`).bump(counters, times);
  } catch (error) {
    console.error(`App ${app} stats update failed`, error);
  }
}

/** Every queue an app may publish to: its producers' queues, consumed queues and their dead-letter queues. */
export function queueNames(bundle: Bundle): string[] {
  const { producers = {}, consumers = {} } = bundle.queues ?? {};
  return [...new Set([
    ...Object.values(producers), ...Object.keys(consumers),
    ...Object.values(consumers).flatMap((consumer) => (consumer.deadLetterQueue ? [consumer.deadLetterQueue] : [])),
  ])];
}
