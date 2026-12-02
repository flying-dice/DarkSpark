import { Scalar } from "@scalar/hono-api-reference";
import { openAPIRouteHandler } from "hono-openapi";
import { ZodError } from "zod";
import ApplicationFactory from "./ApplicationFactory.ts";
import { HttpError } from "./errors.ts";
import { CreateApp, ListApps, ListProjects } from "./routes/Apps.ts";
import { ProxyApp, SpecDocs } from "./routes/Docs.ts";
import {
  ClearDeadLetters, ControlInstance, GetInstance, ListDeadLetters, ListInstances, RedriveDeadLetters, SendQueueMessage,
  SendWorkflowEvent, StartWorkflow,
} from "./routes/Platform.ts";
import { DeleteSecret, ListSecrets, PutSecret } from "./routes/Secrets.ts";
import { DeleteSpec, GetSpec, ListSpecs, PutSpec } from "./routes/Specs.ts";
import { GetDeployment, ListDeployments, PublishApp, RollbackApp } from "./routes/Deployments.ts";
import { GetDraft, SaveDraft } from "./routes/Drafts.ts";
import { GetActivity, GetDurableObjects, GetEntities, GetObjects, GetStorage } from "./routes/Entities.ts";
import { GetFleet } from "./routes/Fleet.ts";
import { GetHealth } from "./routes/Health.ts";
import { InvokeWorker } from "./routes/Invoke.ts";
import { Mcp } from "./routes/Mcp.ts";
import { CreateResource, InspectResource, ListResources } from "./routes/Resources.ts";

/**
 * The Hono app: every route mounted, cross-cutting middleware installed.
 *
 * Route handlers live under `./routes/`; this module only wires them onto
 * paths. Handlers reach shared services via `c.var.app`.
 */
export const app = ApplicationFactory.createApp();

app.use(async (c, next) => {
  c.header("cache-control", "no-store");
  c.header("x-content-type-options", "nosniff");
  await next();
});

/** Last-chance handler: every failure becomes `{ error }`. */
app.onError((error, c) => {
  if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
  if (error instanceof ZodError) return c.json({ error: `Invalid request: ${error.issues[0]?.path.join(".") || "input"}.` }, 400);
  console.error(error);
  return c.json({ error: "The control plane could not complete the request." }, 500);
});

// REST surface: keep flat so it reads as a table of contents for the API.
app.get("/healthz", ...GetHealth);
app.get("/api/fleet", ...GetFleet);
app.get("/api/projects", ...ListProjects);
app.get("/api/apps", ...ListApps);
app.post("/api/apps", ...CreateApp);
app.get("/api/apps/:app/draft", ...GetDraft);
app.put("/api/apps/:app/draft", ...SaveDraft);
app.get("/api/apps/:app/entities", ...GetEntities);
app.get("/api/apps/:app/storage", ...GetStorage);
app.get("/api/apps/:app/objects", ...GetObjects);
app.get("/api/apps/:app/durable-objects", ...GetDurableObjects);
app.get("/api/apps/:app/activity", ...GetActivity);
app.get("/api/apps/:app/specs", ...ListSpecs);
app.put("/api/apps/:app/specs/:name", ...PutSpec);
app.get("/api/apps/:app/specs/:name", ...GetSpec);
app.delete("/api/apps/:app/specs/:name", ...DeleteSpec);
app.get("/api/apps/:app/workflows", ...ListInstances);
app.post("/api/apps/:app/workflows/:binding/instances", ...StartWorkflow);
app.get("/api/apps/:app/workflows/:binding/instances/:id", ...GetInstance);
app.post("/api/apps/:app/workflows/:binding/instances/:id/events", ...SendWorkflowEvent);
app.post("/api/apps/:app/workflows/:binding/instances/:id/:action", ...ControlInstance);
app.post("/api/apps/:app/queues/:queue/messages", ...SendQueueMessage);
app.get("/api/apps/:app/dead-letters", ...ListDeadLetters);
app.post("/api/apps/:app/dead-letters/redrive", ...RedriveDeadLetters);
app.delete("/api/apps/:app/dead-letters", ...ClearDeadLetters);
app.get("/api/apps/:app/secrets", ...ListSecrets);
app.put("/api/apps/:app/secrets/:name", ...PutSecret);
app.delete("/api/apps/:app/secrets/:name", ...DeleteSecret);
app.get("/api/apps/:app/resources", ...ListResources);
app.post("/api/apps/:app/resources", ...CreateResource);
app.get("/api/apps/:app/resources/:id/inspect", ...InspectResource);
app.get("/api/apps/:app/deployments", ...ListDeployments);
app.get("/api/apps/:app/deployments/:id", ...GetDeployment);
app.post("/api/apps/:app/deployments", ...PublishApp);
app.post("/api/apps/:app/deployments/:id/rollback", ...RollbackApp);
app.post("/api/invoke", ...InvokeWorker);

// Not in the OpenAPI document: the console's Scalar iframe and its "try it" proxy.
app.get("/api/apps/:app/specs/:name/docs", ...SpecDocs);
app.all("/api/apps/:app/proxy/*", ...ProxyApp);

// MCP: same-origin browsers only; agents send no Origin header.
app.use("/mcp", async (c, next) => {
  const origin = c.req.header("origin");
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== c.req.header("host"))) {
    throw new HttpError(403, "MCP origin is not allowed.");
  }
  await next();
});
app.post("/mcp", ...Mcp);
app.all("/mcp", (c) => c.json({ error: "Use POST for stateless MCP." }, 405, { allow: "POST" }));

// OpenAPI JSON generated from the route schemas; rendered by Scalar at `/api`.
app.get("/v3/api-docs", openAPIRouteHandler(app, {
  documentation: { info: { title: "DarkSpark", version: "1.0.0" } },
}));
app.get("/api", Scalar({ url: "/v3/api-docs", _integration: null }));

app.notFound((c) => {
  if (/^\/api\/apps\/[a-z0-9-]+\/(draft|resources|deployments|entities|storage|objects|durable-objects|activity|specs)(?:\/[a-z0-9-]+(?:\/(inspect|rollback))?)?$/.test(c.req.path)) {
    return c.json({ error: "Method not allowed." }, 405);
  }
  return c.json({ error: "Route not found." }, 404);
});
