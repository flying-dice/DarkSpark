/**
 * Minimal typings for the Workers runtime APIs celld provides. Beta APIs
 * (worker loaders, facets, `ctx.exports`) have no published types, so the
 * Durable Object context is deliberately loose.
 */
declare module "cloudflare:workers" {
  export class DurableObject<E = unknown> {
    // biome-ignore lint/suspicious/noExplicitAny: Durable Object context includes beta facet APIs
    ctx: any;
    env: E;
    constructor(ctx: any, env: E);
    fetch?(request: Request): Response | Promise<Response>;
    alarm?(): void | Promise<void>;
    webSocketMessage?(socket: WebSocket, message: string | ArrayBuffer): void | Promise<void>;
    webSocketClose?(socket: WebSocket, code: number, reason: string, wasClean: boolean): void | Promise<void>;
    webSocketError?(socket: WebSocket, error: unknown): void | Promise<void>;
  }

  export class WorkerEntrypoint<E = unknown, P = unknown> {
    ctx: { props: P; exports: Record<string, (options: { props: unknown }) => unknown> };
    env: E;
    fetch?(request: Request): Response | Promise<Response>;
  }

  export class WorkflowEntrypoint<E = unknown> {
    env: E;
    constructor(ctx: unknown, env: E);
    run(event: { payload: unknown; timestamp?: Date; instanceId?: string }, step: WorkflowStep): Promise<unknown>;
  }

  export interface WorkflowStep {
    sleep(name: string, duration: number | string): Promise<void>;
    sleepUntil(name: string, timestamp: Date | number): Promise<void>;
    waitForEvent(name: string, options: { type: string; timeout?: number | string }): Promise<unknown>;
    do<T>(name: string, callback: () => Promise<T>): Promise<T>;
  }
}

/** Workers globals for WebSocket servers. */
declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket;
}

interface ResponseInit {
  webSocket?: WebSocket | null;
}

interface WebSocket {
  accept(): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}
