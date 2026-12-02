import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const apiURL = process.env.API_URL ?? "http://127.0.0.1:3000";
const ingressURL = process.env.WORKER_URL ?? "http://127.0.0.1:8787";
const compose = (...args) => execFileSync("docker", ["compose", ...args], { encoding: "utf8" }).trim();
const peers = ["node-a", "node-b", "node-c"];
const suffix = randomBytes(4).toString("hex");

async function call(path, { method = "GET", data, status = 200 } = {}) {
  const response = await fetch(apiURL + path, {
    method,
    headers: data ? { "content-type": "application/json" } : undefined,
    body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(25_000),
  });
  const actual = await response.json();
  assert.equal(response.status, status, JSON.stringify(actual));
  return actual;
}

async function wait(check, name, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  let failure;
  while (Date.now() < deadline) {
    try {
      const found = await check();
      if (found) return found;
    } catch (error) {
      failure = error;
    }
    await delay(500);
  }
  throw new Error(`Timed out waiting for ${name}`, { cause: failure });
}

const provision = (name) => call("/api/apps", { method: "POST", data: { name }, status: 201 });
const endpoint = (app) => `/api/apps/${app.name}/deployments`;
const publish = (app, data) => call(endpoint(app), { method: "POST", data, status: 201 });
const invoke = (app, node, path = "/") => call("/api/invoke", {
  method: "POST", data: { path: `/apps/${app.name}${path}`, node },
});

async function result(app, node, path) {
  const reply = await invoke(app, node, path);
  assert.equal(reply.status, 200, reply.body);
  return JSON.parse(reply.body);
}

await wait(async () => {
  const fleet = await call("/api/fleet");
  return fleet.active && peers.every((name) =>
    fleet.nodes.some((node) => node.name === name && node.ready && node.version === fleet.active.version));
}, "all three nodes serving one router version");

const pricing = await provision(`pricing-${suffix}`);
assert.deepEqual(pricing, { name: `pricing-${suffix}` });
assert((await call("/api/apps")).apps.some(({ name }) => name === pricing.name));
await call("/api/invoke", { method: "POST", data: { path: "/nest/../__fleet-storage", method: "POST" }, status: 404 });
assert.equal((await fetch(`${ingressURL}/__fleet-storage`, { method: "POST" })).status, 404);
const wasm = "AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=";
await publish(pricing, {
  label: "WASM pricing",
  source: 'import math from "./add.wasm"; export default { fetch() { return Response.json({ price: new WebAssembly.Instance(math).exports.add(100, 20) }); } };',
  wasm: { "add.wasm": wasm },
});
let rpcId = 1;
async function mcp(method, params) {
  const reply = await call("/mcp", { method: "POST", data: { jsonrpc: "2.0", id: rpcId++, method, params } });
  assert(!reply.error && !reply.result?.isError, JSON.stringify(reply));
  return reply.result;
}
async function tool(name, args) {
  const reply = await mcp("tools/call", { name, arguments: args });
  return JSON.parse(reply.content[0].text);
}
assert.equal((await mcp("initialize", { protocolVersion: "2025-06-18" })).protocolVersion, "2025-06-18");
assert((await mcp("tools/list", {})).tools.some(({ name }) => name === "deploy_app"));
const state = await tool("create_app", { name: `storage-${suffix}` });
assert.deepEqual(state, { name: `storage-${suffix}` });
const stateTool = (name, args) => tool(name, { app: state.name, ...args });
await stateTool("create_resource", { name: "orders", kind: "sqlite" });
await stateTool("create_resource", { name: "flags", kind: "kv" });
await stateTool("bind_resource", { alias: "ORDERS", name: "orders" });
await stateTool("bind_resource", { alias: "FLAGS", name: "flags" });
await stateTool("bind_service", { alias: "PRICING", target: pricing.name });
await stateTool("write_file", { path: "lib/message.mjs", content: 'export const greeting = "from a separate module";' });
await stateTool("write_file", { path: "public/hello.html", content: "<h1>celld-test</h1>" });
const source = `
import { DurableObject } from "cloudflare:workers";
import { greeting } from "./lib/message.mjs";
export class Counter extends DurableObject {
  async fetch() {
    const n = (await this.ctx.storage.get("n") ?? 0) + 1;
    await this.ctx.storage.put("n", n);
    return Response.json({ n });
  }
}
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/price") return env.SERVICES.get("PRICING").fetch("https://pricing.internal/");
    if (path === "/object") return env.OBJECTS.get("Counter", "one").fetch(request.url);
    if (path === "/write") {
      await env.FLAGS.put("key", greeting);
      await env.R2.put("sample", greeting);
      await env.ORDERS.exec("CREATE TABLE IF NOT EXISTS totals (id INTEGER PRIMARY KEY, n INTEGER)");
      const n = await env.ORDERS.prepare("INSERT INTO totals VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET n = n + 1 RETURNING n").first("n");
      return Response.json({ n });
    }
    if (path === "/start") {
      await env.QUEUE.send("record");
      const workflow = await env.WORKFLOW.create({ id: "verify", steps: ["double", { sleep: 100 }, "add"], params: 20 });
      return Response.json({ id: workflow.id });
    }
    if (path === "/workflow") return Response.json(await env.WORKFLOW.get("verify").status());
    if (path === "/events") return Response.json({ queued: await env.KV.get("queued"), cron: await env.KV.get("cron") });
    const blob = await env.R2.get("sample");
    return Response.json({ flag: await env.FLAGS.get("key"), blob: blob ? await blob.text() : null });
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      if (message.attempts === 1) message.retry({ delaySeconds: 1 });
      else { await env.KV.put("queued", message.body); message.ack(); }
    }
  },
  async scheduled(event, env) { await env.KV.put("cron", event.cron); },
  workflowStep(name, value) { return name === "double" ? value * 2 : value + 2; },
};`;
await stateTool("write_file", { path: "worker.mjs", content: source });
const first = await stateTool("deploy_app", { label: "MCP draft" });
assert.deepEqual(await result(state, "node-c", "/price"), { price: 120 });
assert.equal((await invoke(state, "node-b", "/hello.html")).body, "<h1>celld-test</h1>");
assert.deepEqual(await result(state, "node-a", "/write"), { n: 1 });
const writes = await Promise.all(peers.map((node) => result(state, node, "/write")));
assert.deepEqual(writes.map(({ n }) => n).sort((a, b) => a - b), [2, 3, 4]);
assert.deepEqual((await stateTool("inspect_resource", { name: "orders", table: "totals" })).rows, [{ id: 1, n: 4 }]);
assert.deepEqual((await stateTool("inspect_resource", { name: "flags" })).entries, [["key", "from a separate module"]]);
assert.deepEqual(await result(state, "node-b", "/"), { flag: "from a separate module", blob: "from a separate module" });
assert.deepEqual(await result(state, "node-a", "/object"), { n: 1 });
assert.deepEqual(await result(state, "node-c", "/object"), { n: 2 });
const { project } = await stateTool("read_project", {});
await publish(state, { ...project, label: "Second revision", files: { ...project.files, "worker.mjs": source + "\n// revision two" } });
await call(`${endpoint(state)}/${first.id}/rollback`, { method: "POST", status: 201 });
assert.deepEqual(await result(state, "node-b", "/"), { flag: "from a separate module", blob: "from a separate module" });
console.log("Passed token-free deployment, MCP, static assets, WASM service calls, durable objects, and concurrent writes from three peers.");

if (process.argv.includes("--background")) {
  await publish(state, { ...project, label: "Background jobs", crons: ["* * * * *"] });
  try {
    assert.deepEqual(await result(state, "node-a", "/start"), { id: "verify" });
    const completed = await wait(async () => {
      const status = await result(state, "node-c", "/workflow");
      assert.notEqual(status.status, "errored", JSON.stringify(status));
      return status.status === "complete" && status;
    }, "workflow checkpoint and sleep");
    assert.equal(completed.output, 42);
    await wait(async () => (await result(state, "node-b", "/events")).queued === "record", "queue redelivery");
    await wait(async () => (await result(state, "node-c", "/events")).cron === "* * * * *", "native cron tick", 95_000);
    console.log("Passed native workflow, queue retry, and per-app cron.");
  } finally {
    await publish(state, { ...project, label: "Stop cron", crons: [] });
  }
}

if (process.argv.includes("--failover")) {
  const runaway = await provision(`runaway-${suffix}`);
  await publish(runaway, { label: "Runaway containment test", source: "export default { fetch() { for (;;) {} } };" });
  const [failed, healthy] = await Promise.all([invoke(runaway, "node-a"), result(pricing, "node-a")]);
  assert.equal(failed.status, 502);
  assert.deepEqual(healthy, { price: 120 });
  await publish(runaway, { label: "End containment test", source: 'export default { fetch() { return new Response("done"); } };' });
  compose("kill", "-s", "SIGKILL", "node-a");
  try {
    await wait(async () => {
      const response = await fetch(`${ingressURL}/apps/${pricing.name}/`, { signal: AbortSignal.timeout(5000) });
      return response.ok && response.headers.get("x-celld-node") !== "node-a" && (await response.json()).price === 120;
    }, "ingress failover");
    await wait(async () => (await result(state, "node-b", "/")).flag === "from a separate module", "database recovery");
    console.log("Passed same-node runaway containment and SIGKILL failover.");
  } finally {
    compose("start", "node-a");
    await wait(async () => (await call("/api/fleet")).nodes.every((node) => node.ready), "restarted peer");
  }
}
