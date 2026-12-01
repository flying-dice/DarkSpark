import { request } from "node:http";
import { HttpError } from "./apps.mjs";

const peers = ["node-a", "node-b", "node-c"];
const suffix = "." + (process.env.APP_HOST_SUFFIX ?? "localhost").toLowerCase();
const appSlug = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const workerURL = (node, path) => `http://${node}:8787${path}`;

async function healthy(node) {
  try {
    const response = await fetch(workerURL(node, "/.well-known/celld/health"), { signal: AbortSignal.timeout(800) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

async function state(node) {
  try {
    const response = await fetch(`http://${node}:8788/state`, { signal: AbortSignal.timeout(1100) });
    if (response.ok) return await response.json();
    await response.body?.cancel();
  } catch {
    return null;
  }
  return null;
}

export async function nodes() {
  return Promise.all(peers.map(async (name) => {
    const [ready, status] = await Promise.all([healthy(name), state(name)]);
    return { name, ready, version: status?.deployment?.version ?? null,
      ownedCells: status?.owned_cells ?? null, residentCells: status?.occupied ?? null, rssBytes: status?.rss_bytes ?? null };
  }));
}

let position = 0;
let probe;
let expires = 0;
async function select(preferred) {
  if (preferred !== undefined) {
    if (!peers.includes(preferred)) throw new HttpError(400, "Unknown peer.");
    if (await healthy(preferred)) return preferred;
    throw new HttpError(503, "Selected peer is unavailable.");
  }
  if (Date.now() >= expires) {
    expires = Date.now() + 1000;
    probe = Promise.all(peers.map(async (node) => await healthy(node) ? node : null));
  }
  const ready = (await probe).filter(Boolean);
  if (!ready.length) throw new HttpError(503, "No fleet peers are ready.");
  return ready[position++ % ready.length];
}

function validatePath(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")
    || /[#\\\s\u0000-\u001f]/.test(path) || path.length > 4096) throw new HttpError(400, "Expected a relative HTTP request path.");
  return path;
}

export function normalizedPath(path) {
  return new URL(validatePath(path), "http://worker").pathname;
}

async function excerpt(response) {
  const reader = response.body?.getReader();
  if (!reader) return { body: "", truncated: false };
  const decoder = new TextDecoder();
  let body = "";
  let remaining = 64 * 1024;
  while (true) {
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

export async function invoke({ path, method = "GET", node, body }) {
  validatePath(path);
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(method)
    || (body !== undefined && (typeof body !== "string" || ["GET", "HEAD"].includes(method)))) {
    throw new HttpError(400, "Invalid method or body.");
  }
  const selected = await select(node);
  try {
    const response = await fetch(workerURL(selected, path), {
      method, body, redirect: "manual", signal: AbortSignal.timeout(20_000),
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" } }),
    });
    return { node: selected, status: response.status, contentType: response.headers.get("content-type"), ...await excerpt(response) };
  } catch {
    throw new HttpError(502, `Worker request to ${selected} failed.`);
  }
}

export async function inspect(input, token) {
  const selected = await select();
  try {
    const response = await fetch(workerURL(selected, "/__fleet-storage"), {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
      headers: { "content-type": "application/json", "x-fleet-inspect": token },
      body: JSON.stringify(input),
    });
    const data = await response.json();
    if (!response.ok) throw new HttpError(response.status, data.error ?? "Storage inspection failed.");
    return data;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, "Storage inspection is unavailable.");
  }
}

function endToEnd(headers) {
  const excluded = new Set([
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer",
    "transfer-encoding", "upgrade", "x-celld-node", "x-fleet-inspect",
    ...(headers.connection ?? "").toString().toLowerCase().split(",").map((item) => item.trim()),
  ]);
  return Object.fromEntries(Object.entries(headers).filter(([key]) => !excluded.has(key)));
}

export async function ingress(incoming, outgoing) {
  const path = validatePath(incoming.url);
  const host = (incoming.headers.host ?? "").split(":")[0].toLowerCase();
  const label = host.endsWith(suffix) ? host.slice(0, -suffix.length) : "";
  const app = appSlug.test(label) ? label : null;
  const node = await select();
  const upstream = request({
    hostname: node, port: 8787, path: app ? `/apps/${app}${path}` : path,
    method: incoming.method, headers: endToEnd(incoming.headers), signal: AbortSignal.timeout(30_000),
  }, (response) => {
    outgoing.writeHead(response.statusCode, { ...endToEnd(response.headers), "x-celld-node": node });
    response.once("error", (error) => outgoing.destroy(error));
    response.pipe(outgoing);
  });
  upstream.once("error", () => {
    expires = 0;
    if (outgoing.headersSent) outgoing.destroy();
    else {
      outgoing.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      outgoing.end("Worker upstream connection failed.");
    }
  });
  outgoing.once("close", () => upstream.destroy());
  incoming.pipe(upstream);
}
