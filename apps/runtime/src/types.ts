export interface Resource {
  name: string;
  kind: "kv" | "sqlite";
}

/** A published app revision as stored in the `fleet-apps` bucket. */
export interface Bundle {
  version: string;
  entry: string;
  files: Record<string, string>;
  compatibilityDate: string;
  wasm: Record<string, string>;
  services?: Record<string, string>;
  bindings?: Record<string, Resource>;
  crons?: string[];
  /** Plain-text environment variables (`env.NAME`). */
  vars?: Record<string, string>;
  /** Secret environment variables, merged in by the control plane at publish time; never shown back. */
  secrets?: Record<string, string>;
  /** Durable Object namespace bindings: alias → exported class name. */
  durableObjects?: Record<string, string>;
  /** Workflow bindings: alias → exported `WorkflowEntrypoint` class name. */
  workflows?: Record<string, string>;
  /** Named queues, private to the app. */
  queues?: QueueConfig;
  /** Worker Loader binding aliases (Dynamic Workers). */
  loaders?: string[];
}

export interface QueueConsumer {
  /** Deliveries after the first before a message is dead-lettered (default 3). */
  maxRetries?: number;
  /** Queue that receives dead-lettered messages. They are always kept in the app's dead-letter list too. */
  deadLetterQueue?: string;
}

export interface QueueConfig {
  /** Producer bindings: alias → queue name. */
  producers?: Record<string, string>;
  /** Consumed queues: queue name → settings. The app's `queue()` handler receives them. */
  consumers?: Record<string, QueueConsumer>;
}

/** Props passed to the per-app {@link FleetAppResources} entrypoint. */
export interface ResourceProps {
  app: string;
  chain: string[];
  version: string;
  services: Record<string, string>;
  bindings: Record<string, Resource>;
  workflows: Record<string, string>;
  queues: string[];
}

export interface WireRequest {
  url: string;
  method: string;
  headers: [string, string][];
  body: ArrayBuffer | null;
}

export interface WireResponse {
  status: number;
  headers: [string, string][];
  body: ArrayBuffer | null;
}

interface R2ObjectBody {
  size: number;
  etag: string;
  json<T>(): Promise<T>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface ObjectMetadata {
  httpMetadata?: { contentType?: string; contentLanguage?: string; contentDisposition?: string; contentEncoding?: string; cacheControl?: string };
  customMetadata?: Record<string, string>;
}

interface R2ObjectHead extends ObjectMetadata {
  key: string;
  size: number;
  etag: string;
  uploaded?: Date;
}

export interface R2Like {
  get(key: string): Promise<(R2ObjectHead & R2ObjectBody) | null>;
  head(key: string): Promise<R2ObjectHead | null>;
  put(key: string, value: unknown, options?: ObjectMetadata): Promise<{ size: number; etag: string }>;
  delete(key: string | string[]): Promise<void>;
  list(options: { prefix?: string; cursor?: string; limit?: number; delimiter?: string; include?: string[] }): Promise<{
    objects: R2ObjectHead[];
    delimitedPrefixes?: string[];
    truncated: boolean;
    cursor?: string;
  }>;
}

export interface WorkerStub {
  fetch(request: Request): Promise<Response>;
  // biome-ignore lint/suspicious/noExplicitAny: RPC methods are defined by the loaded app
  [method: string]: any;
}

export interface WorkerLoader {
  get(id: string, options: () => unknown): { getEntrypoint(name?: string): WorkerStub; getDurableObjectClass(name: string): unknown };
}

export interface StorageStub {
  fetch(request: Request): Promise<Response>;
  read(key: string): Promise<unknown>;
  write(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  kvGet(key: string): Promise<{ value: string; metadata: unknown } | null>;
  kvPut(key: string, value: string, options?: { expirationTtl?: number; expiration?: number; metadata?: unknown }): Promise<void>;
  kvList(options: { prefix?: string; limit?: number; cursor?: string }): Promise<{
    keys: { name: string; expiration?: number; metadata?: unknown }[]; list_complete: boolean; cursor?: string;
  }>;
  sqlBatch(statements: { statement: string; parameters: unknown[] }[]): Promise<
    { columns: string[]; rows: Record<string, unknown>[]; rowsRead: number; rowsWritten: number }[]>;
  sql(statement: string, parameters: unknown[]): Promise<{ columns: string[]; rows: Record<string, unknown>[]; rowsRead: number; rowsWritten: number }>;
  inspect(kind: string, table?: string): Promise<any>;
  /** Add to counters and set timestamps atomically (activity stats). */
  bump(counters: Record<string, number>, times?: Record<string, number>): Promise<void>;
  /** Append to a capped list. */
  append(key: string, item: unknown, max: number): Promise<void>;
  facet(className: string, id: string, bundle: Bundle, input: WireRequest): Promise<WireResponse>;
}

export interface EventDispatchStub {
  deliver(app: string, version: string | null, kind: string, payload: unknown): Promise<any>;
}

export interface WorkflowInstanceStub {
  status(): Promise<unknown>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  terminate(): Promise<void>;
  restart(): Promise<void>;
  sendEvent(event: { type: string; payload?: unknown }): Promise<void>;
}

export interface Env {
  APP_LOADER: WorkerLoader;
  APP_BUNDLES: R2Like;
  APP_OBJECTS: R2Like;
  APP_STORAGE: { getByName(name: string): StorageStub };
  FLEET_QUEUE: {
    send(body: unknown, options?: { delaySeconds?: number }): Promise<void>;
    sendBatch(messages: { body: unknown; delaySeconds?: number }[]): Promise<void>;
  };
  FLEET_WORKFLOW: {
    create(options: { id: string; params: unknown }): Promise<void>;
    get(id: string): Promise<{ status(): Promise<unknown> }>;
  };
  FLEET_APP_WORKFLOW: {
    create(options: { id: string; params: unknown }): Promise<unknown>;
    get(id: string): Promise<WorkflowInstanceStub>;
  };
  FLEET_EVENT_DISPATCH: EventDispatchStub;
}

export interface Ctx {
  exports: Record<string, (options: { props: unknown }) => unknown>;
}
