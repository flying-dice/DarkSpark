import { config } from "../config.ts";
import { HttpError } from "../errors.ts";

const peers = config.peerAddr ? ["node-a"] : ["node-a", "node-b", "node-c"];
const appSlug = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const inspectionPath = "/__fleet-storage";
const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
export type Method = (typeof methods)[number];

const workerURL = (node: string, path: string) => `http://${config.peerAddr ?? `${node}:8787`}${path}`;

export interface NodeStatus {
  name: string;
  ready: boolean;
  version: string | null;
  ownedCells: number | null;
  residentCells: number | null;
  rssBytes: number | null;
}

export interface InvokeInput { path: unknown; method?: unknown; node?: unknown; body?: unknown }

function validatePath(path: unknown): string {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")
    || /[#\\\s\u0000-\u001f]/.test(path) || path.length > 4096) throw new HttpError(400, "Expected a relative HTTP request path.");
  return path;
}

function publicWorkerPath(path: string): string {
  if (new URL(path, "http://worker").pathname === inspectionPath) throw new HttpError(404, "Route not found.");
  return path;
}

async function excerpt(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return { body: "", truncated: false };
  const decoder = new TextDecoder();
  let body = "";
  let remaining = 64 * 1024;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return { body: body + decoder.decode(), truncated: false };
    body += decoder.decode(value.subarray(0, remaining), { stream: true });
    if (value.byteLength > remaining) {
      await reader.cancel();
      return { body: body + decoder.decode(), truncated: true };
    }
    remaining -= value.byteLength;
  }
}

const hopByHop = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer",
  "transfer-encoding", "upgrade", "x-celld-node"];

function endToEnd(headers: Headers): Headers {
  const excluded = new Set([
    ...hopByHop, ...(headers.get("connection") ?? "").toLowerCase().split(",").map((item) => item.trim()),
  ]);
  const result = new Headers();
  headers.forEach((value, key) => {
    if (!excluded.has(key)) result.set(key, value);
  });
  return result;
}

/** Health probing, load balancing, test invocation and ingress across celld peers. */
export class FleetService {
  #position = 0;
  #probe?: Promise<(string | null)[]>;
  #expires = 0;

  async #healthy(node: string): Promise<boolean> {
    try {
      const response = await fetch(workerURL(node, "/.well-known/celld/health"), { signal: AbortSignal.timeout(800) });
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    }
  }

  async #state(node: string) {
    try {
      const address = config.peerInternalAddr ?? `${node}:8788`;
      const response = await fetch(`http://${address}/state`, { signal: AbortSignal.timeout(1100) });
      if (response.ok) return (await response.json()) as Record<string, any>;
      await response.body?.cancel();
    } catch {
      return null;
    }
    return null;
  }

  nodes(): Promise<NodeStatus[]> {
    return Promise.all(peers.map(async (name) => {
      const [ready, status] = await Promise.all([this.#healthy(name), this.#state(name)]);
      return {
        name, ready, version: status?.deployment?.version ?? null, ownedCells: status?.owned_cells ?? null,
        residentCells: status?.occupied ?? null, rssBytes: status?.rss_bytes ?? null,
      };
    }));
  }

  async #select(preferred?: unknown): Promise<string> {
    if (preferred !== undefined) {
      if (typeof preferred !== "string" || !peers.includes(preferred)) throw new HttpError(400, "Unknown peer.");
      if (await this.#healthy(preferred)) return preferred;
      throw new HttpError(503, "Selected peer is unavailable.");
    }
    if (Date.now() >= this.#expires) {
      this.#expires = Date.now() + 1000;
      this.#probe = Promise.all(peers.map(async (node) => (await this.#healthy(node) ? node : null)));
    }
    const ready = ((await this.#probe) ?? []).filter((node): node is string => node !== null);
    if (!ready.length) throw new HttpError(503, "No fleet peers are ready.");
    return ready[this.#position++ % ready.length] as string;
  }

  async invoke({ path, method = "GET", node, body }: InvokeInput) {
    const target = publicWorkerPath(validatePath(path));
    if (!methods.includes(method as Method)
      || (body !== undefined && (typeof body !== "string" || ["GET", "HEAD"].includes(method as string)))) {
      throw new HttpError(400, "Invalid method or body.");
    }
    const selected = await this.#select(node);
    try {
      const response = await fetch(workerURL(selected, target), {
        method: method as Method, body: body as string | undefined, redirect: "manual", signal: AbortSignal.timeout(20_000),
        ...(body === undefined ? {} : { headers: { "content-type": "application/json" } }),
      });
      return { node: selected, status: response.status, contentType: response.headers.get("content-type"), ...await excerpt(response) };
    } catch {
      throw new HttpError(502, `Worker request to ${selected} failed.`);
    }
  }

  async inspect(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const selected = await this.#select();
    try {
      const response = await fetch(workerURL(selected, inspectionPath), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
        headers: { "content-type": "application/json" }, body: JSON.stringify(input),
      });
      const data = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new HttpError(response.status as 404, String(data.error ?? "Storage inspection failed."));
      return data;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, "Storage inspection is unavailable.");
    }
  }

  /**
   * Route a public request to a healthy peer. The Host header selects the app
   * (`<app>.<APP_HOST_SUFFIX>`); otherwise the path is forwarded as is.
   */
  /** The peer and worker URL a public request goes to (Host `<app>.<suffix>` selects the app). */
  async ingressTarget(request: Request): Promise<{ node: string; url: string }> {
    const url = new URL(request.url);
    const path = validatePath(url.pathname + url.search);
    const host = (request.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
    const label = host.endsWith(config.appHostSuffix) ? host.slice(0, -config.appHostSuffix.length) : "";
    const target = publicWorkerPath(appSlug.test(label) ? `/apps/${label}${path}` : path);
    const node = await this.#select();
    return { node, url: workerURL(node, target) };
  }

  /** Headers to forward on a proxied WebSocket handshake. */
  webSocketHeaders(request: Request): Record<string, string> {
    const headers = endToEnd(request.headers);
    for (const name of ["host", "sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-protocol"]) {
      headers.delete(name);
    }
    return Object.fromEntries(headers);
  }

  async ingress(request: Request): Promise<Response> {
    const { node, url } = await this.ingressTarget(request);
    const headers = endToEnd(request.headers);
    headers.delete("host");
    headers.set("accept-encoding", "identity");
    try {
      const upstream = await fetch(url, {
        method: request.method, headers, body: request.body, redirect: "manual",
      });
      const out = endToEnd(upstream.headers);
      out.set("x-celld-node", node);
      return new Response(upstream.body, { status: upstream.status, headers: out });
    } catch {
      this.#expires = 0;
      return new Response("Worker upstream connection failed.", {
        status: 502, headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
  }
}
