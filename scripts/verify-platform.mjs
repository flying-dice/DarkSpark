/**
 * End-to-end checks for the Cloudflare-compatible APIs, through the public
 * ingress, the control API and MCP. Deploys the `platform-tour`,
 * `cloudflare-apis` and `live-chat` examples.
 *
 *   bun run test:platform
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const api = process.env.CELLD_API ?? "http://127.0.0.1:3000";
const ingress = process.env.CELLD_WORKER ?? "http://127.0.0.1:8787";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function wait(check, label, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${label}${last ? `: ${last.message}` : ""}`);
}

async function request(base, path, { method = "GET", body, status } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (status !== undefined) assert.equal(response.status, status, `${method} ${path}: ${text}`);
  else assert.ok(response.ok, `${method} ${path} → ${response.status}: ${text}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const app = (name, path, options) => request(ingress, `/apps/${name}${path}`, options);
const control = (path, options) => request(api, `/api${path}`, options);

async function mcp(name, args) {
  const reply = await request(api, "/mcp", { method: "POST", body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
  const content = reply.result?.content?.[0]?.text;
  assert.ok(!reply.result?.isError, `${name}: ${content}`);
  return JSON.parse(content);
}

function deploy(example) {
  const result = spawnSync("bun", ["scripts/deploy.ts", example], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

for (const example of ["platform-tour", "cloudflare-apis", "live-chat"]) deploy(example);

// Variables and secrets.
assert.equal((await app("platform-tour", "/env")).greeting, "hello from a variable");
await mcp("set_secret", { app: "platform-tour", name: "API_KEY", value: "verify" });
assert.equal((await app("platform-tour", "/env")).hasSecret, true);
assert.ok(!JSON.stringify(await control("/apps/platform-tour/deployments")).includes("verify"), "secret leaked into history");
await control("/apps/platform-tour/secrets/API_KEY", { method: "DELETE", status: 204 });
assert.equal((await app("platform-tour", "/env")).hasSecret, false);

// KV, D1 and R2.
const kv = await app("platform-tour", "/kv");
assert.deepEqual(kv.meta, { value: "Ada", metadata: { role: "admin" } });
assert.deepEqual(kv.users, [{ name: "user:ada", ttl: false }, { name: "user:grace", ttl: true }]);
assert.deepEqual(await app("platform-tour", "/d1"), { total: { total: 12 }, rolledBack: true, rows: 2 });
const r2 = await app("platform-tour", "/r2");
assert.deepEqual(r2.head, { size: 5, type: "text/plain", custom: { owner: "ada" } });
assert.deepEqual(r2.tree, { files: ["top.txt"], folders: ["docs/"] });
console.log("Passed variables, secrets, KV metadata/TTL/list, atomic D1 batch, R2 head/list.");

// Durable Object namespaces and Dynamic Workers.
const name = `n${Date.now()}`;
assert.deepEqual(await app("cloudflare-apis", `/counter/${name}`), { value: 1 });
assert.deepEqual(await app("cloudflare-apis", `/counter/${name}`), { value: 2 });
assert.equal(await app("cloudflare-apis", "/dynamic?name=Ada"), "Hello from a Dynamic Worker, Ada!");

// Workflows: step, sleep, waitForEvent, from the app, the control API and MCP.
const id = `v${Date.now()}`;
await app("cloudflare-apis", `/orders/${id}`, { method: "POST", body: { items: [{ price: 10, qty: 2 }] }, status: 201 });
await wait(async () => (await app("cloudflare-apis", `/orders/${id}`)).status === "waiting", "workflow waiting for event");
await app("cloudflare-apis", `/orders/${id}?approve=verify`);
const done = await wait(async () => {
  const status = await app("cloudflare-apis", `/orders/${id}`);
  assert.notEqual(status.status, "errored", JSON.stringify(status));
  return status.status === "complete" && status;
}, "workflow completion");
assert.deepEqual(done.output, { total: 20, approvedBy: "verify" });
await control(`/apps/cloudflare-apis/workflows/ORDERS/instances`, { method: "POST", body: { id: `${id}-api`, params: { items: [] } }, status: 201 });
await wait(async () => (await mcp("workflow_action", { app: "cloudflare-apis", binding: "ORDERS", id: `${id}-api`, action: "status" })).result.status === "waiting", "API instance waiting");
await mcp("workflow_action", { app: "cloudflare-apis", binding: "ORDERS", id: `${id}-api`, action: "terminate" });
await wait(async () => (await control(`/apps/cloudflare-apis/workflows/ORDERS/instances/${id}-api`)).result.status === "terminated", "terminated instance");
console.log("Passed Durable Object namespaces, Dynamic Workers, and WorkflowEntrypoint step/sleep/event/terminate.");

// Named queues, retries and the dead-letter queue.
await mcp("clear_dead_letters", { app: "cloudflare-apis" });
const task = `t${Date.now()}`;
await app("cloudflare-apis", "/jobs", { method: "POST", body: { task: `${task}-ok` }, status: 202 });
await app("cloudflare-apis", "/jobs", { method: "POST", body: { task: `${task}-bad`, fail: true }, status: 202 });
await mcp("send_queue_message", { app: "cloudflare-apis", queue: "jobs", body: JSON.stringify({ task: `${task}-mcp` }) });
await wait(async () => {
  const { done, dead } = await app("cloudflare-apis", "/jobs");
  return done?.includes(`${task}-ok`) && done.includes(`${task}-mcp`) && dead?.includes(`${task}-bad`);
}, "queue delivery and dead-lettering", 60_000);
const { deadLetters } = await control("/apps/cloudflare-apis/dead-letters");
assert.ok(deadLetters.some((letter) => letter.body.task === `${task}-bad` && letter.movedTo === "jobs-dead"));
await request(api, "/api/apps/cloudflare-apis/queues/undeclared/messages", { method: "POST", body: { body: 1 }, status: 400 });
console.log("Passed named queues, retries, dead-letter queue, and console/MCP sends.");

// Streaming and WebSockets through the ingress.
const ticks = await (await fetch(`${ingress}/apps/live-chat/ticks`)).text();
assert.equal(ticks.match(/data: tick/g)?.length, 3);
const socketURL = `${ingress.replace(/^http/, "ws")}/apps/live-chat/rooms/r${Date.now()}`;
const open = () => new Promise((resolve, reject) => {
  const socket = new WebSocket(socketURL);
  const messages = [];
  socket.onmessage = (event) => messages.push(JSON.parse(event.data));
  socket.onopen = () => resolve({ socket, messages });
  socket.onerror = () => reject(new Error("WebSocket failed"));
});
const [a, b] = [await open(), await open()];
a.socket.send("ping");
await wait(() => b.messages.some((message) => message.text === "ping"), "WebSocket broadcast", 10_000);
a.socket.close();
b.socket.close();
console.log("Passed streamed responses and Durable Object WebSockets through the ingress.");
