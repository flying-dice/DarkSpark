/**
 * Runs inside every app's isolate as `__fleet-entry.mjs`. It wraps the app's
 * own entry module (`./worker.mjs`, rewritten to the real entry at load time)
 * and gives it Cloudflare-style bindings that call back into
 * {@link FleetAppResources} in the router.
 *
 * Compiled to a string by `build.ts` and embedded in the router bundle.
 */
// @ts-expect-error resolved at load time to the app's entry module
import * as appModule from "./worker.mjs";

// biome-ignore lint/suspicious/noExplicitAny: the app module's shape is only known at load time
const worker = (appModule as any).default;

// biome-ignore lint/suspicious/noExplicitAny: the broker is an RPC stub with dynamic methods
type Broker = any;
interface Resource { kind: "kv" | "sqlite"; name: string }
type Input = Request | string | URL;

/** `new Request(...)` over the union, which Bun's overloaded constructor typing rejects. */
const toRequest = (input: Input, init?: RequestInit) =>
  input instanceof Request ? new Request(input, init) : new Request(String(input), init);


function prepared(broker: Broker, resource: string | undefined, statement: string, parameters: unknown[] = []) {
  const query = () => broker.sqlQuery(statement, parameters, resource);
  return {
    __sql: statement,
    __parameters: parameters,
    bind: (...args: unknown[]) => prepared(broker, resource, statement, args),
    async all() {
      const { rows, rowsRead, rowsWritten } = await query();
      return { success: true, results: rows, meta: { rows_read: rowsRead, rows_written: rowsWritten } };
    },
    async run() { return this.all(); },
    async first(column?: string) {
      const row = (await query()).rows[0];
      return column === undefined ? row ?? null : row?.[column] ?? null;
    },
    async raw(options?: { columnNames?: boolean }) {
      const { columns, rows } = await query();
      const result = rows.map((row: Record<string, unknown>) => columns.map((column: string) => row[column]));
      return options?.columnNames ? [columns, ...result] : result;
    },
  };
}

function database(broker: Broker, name?: string) {
  return {
    prepare: (statement: string) => prepared(broker, name, statement),
    /** Runs the prepared statements in one transaction and returns one result each. */
    async batch(statements: { __sql: string; __parameters: unknown[] }[]) {
      const results = await broker.sqlBatch(statements.map((item) => ({ statement: item.__sql, parameters: item.__parameters })), name);
      return results.map(({ rows, rowsRead, rowsWritten }: { rows: unknown[]; rowsRead: number; rowsWritten: number }) =>
        ({ success: true, results: rows, meta: { rows_read: rowsRead, rows_written: rowsWritten } }));
    },
    async exec(statement: string) {
      const { rowsWritten } = await broker.sqlQuery(statement, [], name);
      return { count: rowsWritten };
    },
  };
}

const kvType = (type?: string | { type?: string }) => (typeof type === "object" ? type?.type : type) ?? "text";

function decodeKv(value: string, type: string) {
  if (type === "json") return JSON.parse(value);
  if (type === "arrayBuffer") return new TextEncoder().encode(value).buffer;
  return value;
}

function kv(broker: Broker, name?: string) {
  const store = {
    async get(key: string | string[], type?: string | { type?: string }): Promise<unknown> {
      if (Array.isArray(key)) {
        return new Map(await Promise.all(key.map(async (item) => [item, await store.get(item, type)] as const)));
      }
      const entry = await broker.kvGet(key, name);
      return entry ? decodeKv(entry.value, kvType(type)) : null;
    },
    async getWithMetadata(key: string, type?: string | { type?: string }) {
      const entry = await broker.kvGet(key, name);
      return { value: entry ? decodeKv(entry.value, kvType(type)) : null, metadata: entry?.metadata ?? null };
    },
    put: (key: string, value: unknown, options?: { expirationTtl?: number; expiration?: number; metadata?: unknown }) =>
      broker.kvPut(key, value, options, name),
    delete: (key: string) => broker.kvDelete(key, name),
    list: (options?: { prefix?: string; limit?: number; cursor?: string }) => broker.kvList(options ?? {}, name),
  };
  return store;
}

/** Streams a request through the broker's `fetch`, tagged with its target. */
function routed(broker: Broker, header: string, value: string, input: Input, init?: RequestInit): Promise<Response> {
  const request = toRequest(input, init);
  // A WebSocket can't cross back out of this isolate, so the router makes the upgrade call itself.
  if (header === "x-fleet-durable" && request.headers.get("upgrade")?.toLowerCase() === "websocket") {
    return Promise.resolve(new Response(null, { status: 204, headers: { "x-fleet-upgrade": value } }));
  }
  const headers = new Headers(request.headers);
  headers.set(header, value);
  return broker.fetch(new Request(request.url, { method: request.method, headers, body: request.body }));
}


function objectHead(result: { key: string; size: number; etag: string; uploaded?: number; httpMetadata?: unknown; customMetadata?: unknown }) {
  const { uploaded, ...rest } = result;
  return { ...rest, uploaded: uploaded === undefined ? undefined : new Date(uploaded) };
}

function objects(broker: Broker) {
  return {
    async get(key: string) {
      const result = await broker.objectRead(key);
      if (!result) return null;
      const { bytes, ...head } = result;
      return { ...objectHead(head), arrayBuffer: async () => bytes, text: async () => new TextDecoder().decode(bytes),
        json: async () => JSON.parse(new TextDecoder().decode(bytes)),
        body: new Response(bytes).body };
    },
    async head(key: string) {
      const result = await broker.objectHead(key);
      return result ? objectHead(result) : null;
    },
    put: (key: string, value: unknown, options?: unknown) => broker.objectWrite(key, value, options),
    delete: (keys: string | string[]) => broker.objectDelete(keys),
    async list(options?: unknown) {
      const page = await broker.objectList(options);
      return { ...page, objects: page.objects.map(objectHead) };
    },
  };
}

interface PlatformConfig {
  durableObjects?: Record<string, string>;
  workflows?: Record<string, string>;
  queues?: { producers?: Record<string, string> };
  loaders?: string[];
}

/** Cloudflare-style Durable Object namespace: `env.ROOMS.getByName("lobby").fetch(request)`. */
function namespace(broker: Broker, className: string) {
  const makeId = (value: string, name?: string) => ({ name, toString: () => value, equals: (other: { toString(): string }) => String(other) === value });
  type Id = ReturnType<typeof makeId>;
  const stub = (id: Id) => ({
    id, name: id.name,
    fetch: (input: Input, init?: RequestInit) => routed(broker, "x-fleet-durable", JSON.stringify([className, id.toString()]), input, init),
  });
  const ns = {
    idFromName: (name: string) => makeId(name, name),
    idFromString: (value: string) => makeId(value),
    newUniqueId: () => makeId([...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("")),
    get: (id: Id) => stub(id),
    getByName: (name: string) => stub(makeId(name, name)),
    jurisdiction: () => ns,
  };
  return ns;
}

/** A Cloudflare Workflows binding backed by the router's durable workflow. */
function workflowBinding(broker: Broker, binding: string) {
  const instance = (id: string) => ({
    id,
    status: () => broker.workflowAction(binding, id, "status"),
    pause: () => broker.workflowAction(binding, id, "pause"),
    resume: () => broker.workflowAction(binding, id, "resume"),
    terminate: () => broker.workflowAction(binding, id, "terminate"),
    restart: () => broker.workflowAction(binding, id, "restart"),
    sendEvent: (event: { type: string; payload?: unknown }) => broker.workflowAction(binding, id, "sendEvent", event),
  });
  return {
    async create(options: { id?: string; params?: unknown } = {}) {
      return instance(await broker.workflowStart(binding, options));
    },
    async createBatch(batch: { id?: string; params?: unknown }[]) {
      return Promise.all(batch.map(async (options) => instance(await broker.workflowStart(binding, options))));
    },
    async get(id: string) {
      await broker.workflowAction(binding, id, "status");
      return instance(id);
    },
  };
}

function producer(broker: Broker, queue: string) {
  return {
    send: (body: unknown, options?: { delaySeconds?: number; contentType?: string }) => broker.queuePublish(queue, [{ body, delaySeconds: options?.delaySeconds }]),
    sendBatch: (messages: { body: unknown; delaySeconds?: number }[], options?: { delaySeconds?: number }) =>
      broker.queuePublish(queue, messages.map((message) => ({ body: message.body, delaySeconds: message.delaySeconds ?? options?.delaySeconds }))),
  };
}

interface WorkerCode {
  mainModule: string;
  modules: Record<string, unknown>;
  compatibilityDate?: string;
  compatibilityFlags?: string[];
  env?: Record<string, unknown>;
}

/** Dynamic Workers (`worker_loaders`): code supplied at runtime runs in its own isolate, loaded by the router. */
function loader(broker: Broker) {
  const load = (key: () => Promise<string>, getCode: () => WorkerCode | Promise<WorkerCode>) => {
    let code: Promise<WorkerCode> | undefined;
    const entrypoint = (name?: string) => ({
      async fetch(input: Input, init?: RequestInit) {
        const request = toRequest(input, init);
        code ??= Promise.resolve(getCode());
        const response = await broker.loaderFetch(await key(), await code, name ?? null, {
          url: request.url, method: request.method, headers: [...request.headers],
          body: request.body ? await request.arrayBuffer() : null,
        });
        return new Response(response.body, { status: response.status, headers: response.headers });
      },
    });
    return { getEntrypoint: entrypoint, dispose() { code = undefined; } };
  };
  return {
    get: (id: string, getCode: () => WorkerCode | Promise<WorkerCode>) => load(async () => `id:${id}`, getCode),
    load(code: WorkerCode) {
      return load(async () => {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(code)));
        return `anon:${[...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
      }, () => code);
    },
  };
}

function bindingsFor(broker: Broker, configured?: Record<string, Resource>, vars?: Record<string, string>, platform: PlatformConfig = {}) {
  return {
    ...vars,
    ...Object.fromEntries(Object.entries(platform.durableObjects ?? {}).map(([alias, className]) => [alias, namespace(broker, className)])),
    ...Object.fromEntries(Object.keys(platform.workflows ?? {}).map((alias) => [alias, workflowBinding(broker, alias)])),
    ...Object.fromEntries(Object.entries(platform.queues?.producers ?? {}).map(([alias, queue]) => [alias, producer(broker, queue)])),
    ...Object.fromEntries((platform.loaders ?? []).map((alias) => [alias, loader(broker)])),
    ...Object.fromEntries(Object.entries(configured ?? {}).map(([alias, { kind, name }]) =>
      [alias, kind === "kv" ? kv(broker, name) : database(broker, name)])),
    KV: kv(broker),
    DB: database(broker),
    R2: objects(broker),
    OBJECTS: {
      get(className: string, name: string) {
        return { fetch: (input: Input, init?: RequestInit) => routed(broker, "x-fleet-durable", JSON.stringify([className, name]), input, init) };
      },
    },
    SERVICES: {
      get(alias: string) {
        return { fetch: (input: Input, init?: RequestInit) => routed(broker, "x-fleet-service", alias, input, init) };
      },
    },
    ASSETS: {
      async fetch(input: Input, init?: RequestInit) {
        const request = toRequest(input, init);
        const value = await broker.assetRead(new URL(request.url).pathname, request.method);
        return value
          ? new Response(value.body, { headers: { "content-type": value.contentType, "x-content-type-options": "nosniff" } })
          : new Response("Asset not found", { status: 404 });
      },
    },
    QUEUE: {
      send: (body: unknown, options?: { delaySeconds?: number }) => broker.queueSend(body, options),
      sendBatch: (messages: unknown[]) => broker.queueSendBatch(messages),
    },
    WORKFLOW: {
      async create(options: unknown) {
        const id = await broker.workflowCreate(options);
        return { id, status: () => broker.workflowStatus(id) };
      },
      get: (id: string) => ({ id, status: () => broker.workflowStatus(id) }),
    },
  };
}

interface IsolateEnv {
  __fleetResources: Broker;
  __fleetBindings?: Record<string, Resource>;
  __fleetVars?: Record<string, string>;
  __fleetPlatform?: PlatformConfig;
}

// biome-ignore lint/suspicious/noExplicitAny: the app's execution context is opaque to the wrapper
type Ctx = any;

function handler(env: IsolateEnv, ctx: Ctx) {
  const bindings = bindingsFor(env.__fleetResources, env.__fleetBindings, env.__fleetVars, env.__fleetPlatform);
  return { bindings, instance: typeof worker === "function" ? new worker(ctx, bindings) : worker };
}

interface WorkflowReplay {
  className: string;
  event: unknown;
  journal: Record<string, { v: unknown }>;
  execute?: string;
}

type WorkflowSignal =
  | { kind: "done"; output: unknown }
  | { kind: "result"; value: unknown }
  | { kind: "do"; name: string; config?: unknown }
  | { kind: "sleep"; name: string; duration: number | string }
  | { kind: "sleepUntil"; name: string; timestamp: number }
  | { kind: "event"; name: string; options: unknown };

/** Thrown to unwind `run()` at the first step the journal doesn't cover. Don't catch it in workflow code. */
class Suspend {
  constructor(readonly signal: WorkflowSignal) {}
}

interface QueueRecord { id: string; timestamp: number; body: unknown; attempts: number }
type Decision = { ack: true } | { retry: true; delaySeconds?: number };

/** RPC surface the router calls to deliver non-HTTP events into the app. */
export const FleetEvents = {
  async deliverQueue(input: QueueRecord[] | { queue: string; records: QueueRecord[] }, env: IsolateEnv, ctx: Ctx) {
    const { queue, records } = Array.isArray(input) ? { queue: "default", records: input } : input;
    const { instance, bindings } = handler(env, ctx);
    if (typeof instance.queue !== "function") throw new Error("No queue handler exported.");
    const decisions: Record<string, Decision> = {};
    const mark = (id: string, decision: Decision) => { if (!Object.hasOwn(decisions, id)) decisions[id] = decision; };
    const messages = records.map((record) => ({
      ...record, timestamp: new Date(record.timestamp),
      ack: () => mark(record.id, { ack: true }),
      retry: (options?: { delaySeconds?: number }) => mark(record.id, { retry: true, delaySeconds: options?.delaySeconds }),
    }));
    const batch = {
      queue, messages,
      ackAll: () => messages.forEach((message) => message.ack()),
      retryAll: (options?: { delaySeconds?: number }) => messages.forEach((message) => message.retry(options)),
    };
    try {
      await instance.queue(batch, bindings, ctx);
      batch.ackAll();
    } catch (error) {
      console.error("Queue handler failed", error);
      batch.retryAll();
    }
    return decisions;
  },

  deliverScheduled(event: unknown, env: IsolateEnv, ctx: Ctx) {
    const { instance, bindings } = handler(env, ctx);
    if (typeof instance.scheduled !== "function") throw new Error("No scheduled handler exported.");
    return instance.scheduled(event, bindings, ctx);
  },

  /**
   * Replays a workflow's `run()` up to its next unrecorded step and reports it
   * (see `FleetAppWorkflow` in the router). With `execute`, runs that step's
   * callback and returns its result.
   */
  async runWorkflow({ className, event, journal, execute }: WorkflowReplay, env: IsolateEnv, ctx: Ctx): Promise<WorkflowSignal> {
    const { bindings } = handler(env, ctx);
    // biome-ignore lint/suspicious/noExplicitAny: a user-defined WorkflowEntrypoint subclass
    const Workflow = (appModule as any)[className];
    if (typeof Workflow !== "function") throw new Error(`Workflow class ${className} is not exported from the entry module.`);
    const instance = new Workflow(ctx, bindings);
    const recorded = (name: string) => Object.hasOwn(journal, name);
    const step = {
      async do(name: string, configOrCallback: unknown, maybeCallback?: () => unknown) {
        const callback = (typeof configOrCallback === "function" ? configOrCallback : maybeCallback) as () => unknown;
        if (recorded(name)) return journal[name]?.v;
        if (execute === name) throw new Suspend({ kind: "result", value: await callback() });
        throw new Suspend({ kind: "do", name, config: typeof configOrCallback === "function" ? undefined : configOrCallback });
      },
      async sleep(name: string, duration: number | string) {
        if (!recorded(name)) throw new Suspend({ kind: "sleep", name, duration });
      },
      async sleepUntil(name: string, timestamp: Date | number) {
        if (!recorded(name)) throw new Suspend({ kind: "sleepUntil", name, timestamp: new Date(timestamp).getTime() });
      },
      async waitForEvent(name: string, options: { type: string; timeout?: number | string }) {
        if (recorded(name)) return journal[name]?.v;
        throw new Suspend({ kind: "event", name, options });
      },
    };
    try {
      return { kind: "done", output: await instance.run(event, step) };
    } catch (error) {
      if (error instanceof Suspend) return error.signal;
      throw error;
    }
  },

  deliverWorkflowStep({ name, value }: { name: string; value: unknown }, env: IsolateEnv, ctx: Ctx) {
    const { instance, bindings } = handler(env, ctx);
    if (typeof instance.workflowStep !== "function") throw new Error("No workflowStep handler exported.");
    return instance.workflowStep(name, value, bindings, ctx);
  },
};

export default {
  fetch(request: Request, env: IsolateEnv, ctx: Ctx) {
    const { instance, bindings } = handler(env, ctx);
    return instance.fetch(request, bindings, ctx);
  },
};
