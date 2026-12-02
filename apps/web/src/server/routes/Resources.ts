import ApplicationFactory from "../ApplicationFactory.ts";
import { ResourceData, ResourcesData, looseObject } from "../schemas/index.ts";
import { appParameter, idParameter, operation, param, readJson } from "./http.ts";

/** `GET /api/apps/:app/resources` — named KV and SQLite resources. */
export const ListResources = ApplicationFactory.createHandlers(
  operation("listResources", "List named app resources", ResourcesData, { parameters: [appParameter] }),
  (c) => c.json({ resources: c.var.app.apps.resources(param(c, "app")) }),
);

/** `POST /api/apps/:app/resources` — create a named resource. */
export const CreateResource = ApplicationFactory.createHandlers(
  operation("createResource", "Create a named resource", ResourceData, {
    status: 201, request: ResourceData, parameters: [appParameter],
  }),
  async (c) => c.json(c.var.app.apps.createResource(param(c, "app"), await readJson(c)), 201),
);

/** `GET /api/apps/:app/resources/:id/inspect` — KV entries, or SQLite tables (add `?table=` for rows). */
export const InspectResource = ApplicationFactory.createHandlers(
  operation("inspectResource", "Inspect a named resource", looseObject, {
    parameters: [appParameter, idParameter, { in: "query", name: "table", schema: { type: "string" } }],
  }),
  async (c) => {
    const { apps, fleet } = c.var.app;
    c.var.app.requireReady();
    const app = param(c, "app");
    const id = param(c, "id");
    return c.json(await fleet.inspect({ app, ...apps.resource(app, id), table: c.req.query("table") }));
  },
);
