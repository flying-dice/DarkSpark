import ApplicationFactory from "../ApplicationFactory.ts";
import { HealthData } from "../schemas/index.ts";
import { json, operation } from "./http.ts";

/** `GET /healthz` — 200 once the router is deployed, 503 while the fleet starts. */
export const GetHealth = ApplicationFactory.createHandlers(
  operation("getHealth", "Control service readiness", HealthData, {
    extraResponses: { 503: { description: "Fleet is starting", content: json(HealthData) } },
  }),
  (c) => c.json({ ready: c.var.app.ready }, c.var.app.ready ? 200 : 503),
);
