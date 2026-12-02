/**
 * Types for code that runs *inside* an app on celld: the bindings the router
 * provides (see `app-entry.ts`) and the handler shapes it calls.
 *
 * ```ts
 * import type { Bindings, Handler } from "@darkspark/runtime/sdk";
 * type Env = Bindings & { COUNTER: KV };
 * export default { fetch: (request, env) => ... } satisfies Handler<Env>;
 * ```
 */

type Input = Request | string | URL;

export interface KV {
  /** `type` is `"text"` (default), `"json"` or `"arrayBuffer"`. Pass an array of keys to read several at once. */
  get(key: string | string[], type?: "text" | "json" | "arrayBuffer" | { type?: "text" | "json" | "arrayBuffer" }): Promise<any>;
  getWithMetadata<M = unknown>(key: string, type?: "text" | "json" | "arrayBuffer"): Promise<{ value: any; metadata: M | null }>;
  /** `expirationTtl` is in seconds (at least 60); `expiration` is a Unix timestamp. Metadata is limited to 1 KiB of JSON. */
  put(key: string, value: unknown, options?: { expirationTtl?: number; expiration?: number; metadata?: unknown }): Promise<void>;
  delete(key: string): Promise<void>;
  /** Keys in lexicographic order. Continue with `cursor` while `list_complete` is false. */
  list<M = unknown>(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{
    keys: { name: string; expiration?: number; metadata?: M }[];
    list_complete: boolean;
    cursor?: string;
  }>;
}

export interface Statement {
  bind(...parameters: unknown[]): Statement;
  all<T = Record<string, unknown>>(): Promise<{ success: true; results: T[]; meta: { rows_read: number; rows_written: number } }>;
  run(): ReturnType<Statement["all"]>;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  raw(options?: { columnNames?: boolean }): Promise<unknown[][]>;
}

/** SQLite database, D1-style. */
export interface Database {
  prepare(statement: string): Statement;
  /** Runs the statements in one transaction: they all apply or none do. At most 100. */
  batch<T = Record<string, unknown>>(statements: Statement[]): Promise<{ success: true; results: T[]; meta: { rows_read: number; rows_written: number } }[]>;
  exec(statement: string): Promise<{ count: number }>;
}

export interface ObjectMetadata {
  httpMetadata?: { contentType?: string; contentLanguage?: string; contentDisposition?: string; contentEncoding?: string; cacheControl?: string };
  customMetadata?: Record<string, string>;
}

export interface ObjectHead extends ObjectMetadata {
  key: string;
  size: number;
  etag: string;
  uploaded?: Date;
}

export interface StoredObject extends ObjectHead {
  body: ReadableStream<Uint8Array> | null;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
  json<T = unknown>(): Promise<T>;
}

/** Object storage, R2-style. Keys are private to the app. */
export interface Objects {
  get(key: string): Promise<StoredObject | null>;
  head(key: string): Promise<ObjectHead | null>;
  put(key: string, value: string | ArrayBuffer | Uint8Array, options?: ObjectMetadata): Promise<{ size: number; etag: string }>;
  /** One key or up to 1000. */
  delete(keys: string | string[]): Promise<void>;
  list(options?: { prefix?: string; cursor?: string; limit?: number; delimiter?: string }): Promise<{
    objects: ObjectHead[];
    delimitedPrefixes: string[];
    truncated: boolean;
    cursor?: string;
  }>;
}

export interface Fetcher {
  fetch(input: Input, init?: RequestInit): Promise<Response>;
}

export interface Queue<T = unknown> {
  send(body: T, options?: { delaySeconds?: number }): Promise<void>;
  sendBatch(messages: { body: T; delaySeconds?: number }[]): Promise<void>;
}

export type WorkflowStep = string | { sleep: number };

export interface WorkflowInstance {
  id: string;
  status(): Promise<unknown>;
}

export interface Workflows {
  create(options: { id?: string; steps: WorkflowStep[]; params?: unknown }): Promise<WorkflowInstance>;
  get(id: string): WorkflowInstance;
}

export interface DurableObjectId {
  /** The name passed to `idFromName`, when there was one. */
  name?: string;
  toString(): string;
  equals(other: DurableObjectId): boolean;
}

export interface DurableObjectStub extends Fetcher {
  id: DurableObjectId;
  name?: string;
}

/** A Durable Object namespace binding (`durableObjects` in the project). Stubs support `fetch`, including WebSocket upgrades. */
export interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId;
  idFromString(id: string): DurableObjectId;
  newUniqueId(): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub;
  getByName(name: string): DurableObjectStub;
}

export interface WorkflowInstanceHandle {
  id: string;
  status(): Promise<{ status: string; output?: unknown; error?: unknown }>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  terminate(): Promise<void>;
  restart(): Promise<void>;
  sendEvent(event: { type: string; payload?: unknown }): Promise<void>;
}

/** A Cloudflare Workflows binding (`workflows` in the project) for an exported `WorkflowEntrypoint` class. */
export interface WorkflowBinding<P = unknown> {
  create(options?: { id?: string; params?: P }): Promise<WorkflowInstanceHandle>;
  createBatch(batch: { id?: string; params?: P }[]): Promise<WorkflowInstanceHandle[]>;
  get(id: string): Promise<WorkflowInstanceHandle>;
}

export interface WorkerCode {
  mainModule: string;
  modules: Record<string, string | { js?: string; cjs?: string; text?: string; json?: unknown; wasm?: Uint8Array }>;
  compatibilityDate?: string;
  compatibilityFlags?: string[];
  /** Plain JSON values only: a loaded Worker gets no bindings and no network. */
  env?: Record<string, unknown>;
}

export interface WorkerStub {
  getEntrypoint(name?: string): Fetcher;
  dispose(): void;
}

/** A Worker Loader binding (`loaders` in the project): Dynamic Workers. */
export interface WorkerLoader {
  get(id: string, getCode: () => WorkerCode | Promise<WorkerCode>): WorkerStub;
  load(code: WorkerCode): WorkerStub;
}

/** Bindings every app gets. Named resources are added per app (`KV`, `Database`). */
export interface Bindings {
  KV: KV;
  DB: Database;
  R2: Objects;
  /** Durable Objects exported from the app's entry module: `env.OBJECTS.get("Counter", "name")`. */
  OBJECTS: { get(className: string, name: string): Fetcher };
  /** Other apps, by the alias in `services`. */
  SERVICES: { get(alias: string): Fetcher };
  /** Files under `public/`. */
  ASSETS: Fetcher;
  QUEUE: Queue;
  WORKFLOW: Workflows;
}

export interface Message<T = unknown> {
  id: string;
  timestamp: Date;
  attempts: number;
  body: T;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface MessageBatch<T = unknown> {
  queue: string;
  messages: Message<T>[];
  ackAll(): void;
  retryAll(options?: { delaySeconds?: number }): void;
}

export interface ScheduledEvent {
  cron: string;
  scheduledTime: number;
}

/** Handlers celld calls. All are optional; export the ones the app needs. */
export interface Handler<E = Bindings> {
  fetch?(request: Request, env: E, ctx: unknown): Response | Promise<Response>;
  queue?(batch: MessageBatch, env: E, ctx: unknown): void | Promise<void>;
  scheduled?(event: ScheduledEvent, env: E, ctx: unknown): void | Promise<void>;
  /** Runs one named workflow step; the return value is passed to the next step. */
  workflowStep?(name: string, value: unknown, env: E, ctx: unknown): unknown | Promise<unknown>;
}
