import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import {
  HttpError, createResource, current, draft, history, initialize, listApps, provision, publishApp,
  resource, resources, revision, rollback, saveDraft, scopedApp, stateDirectory,
} from "./apps.mjs";
import { ingress, inspect, invoke, nodes, normalizedPath } from "./fleet.mjs";
import { handleMcp } from "./mcp.mjs";

const tokenFile = join(stateDirectory, "token");
let token = process.env.CONTROL_TOKEN?.trim();
if (token && token.length < 16) throw new Error("CONTROL_TOKEN must have at least 16 characters.");
if (!token) {
  try {
    token = (await readFile(tokenFile, "utf8")).trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    token = randomBytes(32).toString("hex");
    await writeFile(tokenFile, token + "\n", { flag: "wx", mode: 0o600 });
  }
}
const credential = Buffer.from(`Bearer ${token}`);
const inspectionKey = createHmac("sha256", token).update("fleet-storage-inspection").digest("hex");
const inspectResource = (input) => inspect(input, inspectionKey);

let ready = false;
function requireReady() {
  if (!ready) throw new HttpError(503, "The fleet is starting.");
}

function json(response, status, value, headers = {}) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers,
  });
  response.end(JSON.stringify(value));
}

function fail(response, error) {
  if (response.headersSent) return response.destroy();
  if (error instanceof HttpError) return json(response, error.status, { error: error.message });
  console.error(error);
  return json(response, 500, { error: "The control plane could not complete the request." });
}

async function body(request) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new HttpError(415, "Send Content-Type: application/json.");
  }
  const limit = 4 * 1024 * 1024;
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      throw new HttpError(413, "Request exceeds 4 MiB.");
    }
    chunks.push(chunk);
  }
  try {
    const valid = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!valid || typeof valid !== "object" || Array.isArray(valid)) throw new Error();
    return valid;
  } catch {
    throw new HttpError(400, "Send a valid JSON object.");
  }
}

async function control(request, response) {
  const { method } = request;
  const url = new URL(request.url, "http://control");
  const path = url.pathname;
  if (method === "GET" && path === "/healthz") return json(response, ready ? 200 : 503, { ready });

  const supplied = Buffer.from(request.headers.authorization ?? "");
  const admin = supplied.length === credential.length && timingSafeEqual(supplied, credential);
  const scope = admin ? null : scopedApp(request.headers.authorization);
  if (!admin && !scope) {
    request.resume();
    return json(response, 401, { error: "A valid fleet or app token is required." }, { "www-authenticate": "Bearer" });
  }

  if (path === "/mcp") {
    const origin = request.headers.origin;
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== request.headers.host)) {
      throw new HttpError(403, "MCP origin is not allowed.");
    }
    if (method !== "POST") return json(response, 405, { error: "Use POST for stateless MCP." }, { allow: "POST" });
    const result = await handleMcp(await body(request), { scope, requireReady, inspect: inspectResource });
    if (result === null) {
      response.writeHead(202);
      return response.end();
    }
    return json(response, 200, result);
  }

  if (path === "/api/fleet" && method === "GET") {
    const [peers, active] = await Promise.all([nodes(), current()]);
    return json(response, 200, { nodes: peers, active, updatedAt: new Date().toISOString() });
  }
  if (path === "/api/apps") {
    if (method === "GET") return json(response, 200, { apps: listApps(scope), admin });
    if (method === "POST" && admin) return json(response, 201, provision((await body(request)).name));
    if (method === "POST") throw new HttpError(403, "Administrator token required.");
  }
  if (path === "/api/invoke" && method === "POST") {
    const input = await body(request);
    const target = normalizedPath(input.path);
    if (scope && target !== `/apps/${scope}` && !target.startsWith(`/apps/${scope}/`)) {
      throw new HttpError(403, "Token is scoped to a different app.");
    }
    return json(response, 200, await invoke(input));
  }

  const route = /^\/api\/apps\/([a-z0-9-]+)\/(draft|resources|deployments)(?:\/([a-z0-9-]+)(?:\/(inspect|rollback))?)?$/.exec(path);
  if (!route) throw new HttpError(404, "Route not found.");
  const [, app, section, id, action] = route;
  if (scope && scope !== app) throw new HttpError(403, "Token is scoped to a different app.");
  if (section === "draft" && !id) {
    if (method === "GET") return json(response, 200, draft(app));
    if (method === "PUT") return json(response, 200, saveDraft(app, await body(request)));
  }
  if (section === "resources") {
    if (method === "GET" && !id) return json(response, 200, { resources: resources(app) });
    if (method === "POST" && !id) return json(response, 201, createResource(app, await body(request)));
    if (method === "GET" && id && action === "inspect") {
      requireReady();
      return json(response, 200, await inspectResource({ app, ...resource(app, id), table: url.searchParams.get("table") ?? undefined }));
    }
  }
  if (section === "deployments") {
    if (method === "GET" && !action) return json(response, 200, id ? revision(app, id) : { deployments: history(app) });
    if (method === "POST" && (!id || action === "rollback")) {
      requireReady();
      if (id) request.resume();
      const result = id ? await rollback(app, id) : await publishApp(app, await body(request));
      return json(response, 201, result, { location: `/api/apps/${app}/deployments/${result.id}` });
    }
  }
  throw new HttpError(405, "Method not allowed.");
}

createServer({ requestTimeout: 25_000 }, (request, response) =>
  control(request, response).catch((error) => fail(response, error))).listen(3000, "0.0.0.0");
createServer({ requestTimeout: 25_000 }, (request, response) =>
  ingress(request, response).catch((error) => fail(response, error))).listen(8787, "0.0.0.0");

try {
  await initialize(inspectionKey);
  ready = true;
  console.log("celld-test API and Worker ingress ready.");
} catch (error) {
  console.error("Fleet startup failed:", error.stderr?.trim() ?? error.message);
  process.exit(1);
}
