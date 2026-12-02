import { z } from "zod";
import ApplicationFactory from "../ApplicationFactory.ts";
import { HttpError } from "../errors.ts";
import { ActivityData, DurableData, EntitiesData, ObjectsData, StorageData } from "../schemas/index.ts";
import { appParameter, operation, param } from "./http.ts";

/** `GET /api/apps/:app/entities` — storage, services, crons and files declared by the active revision. */
export const GetEntities = ApplicationFactory.createHandlers(
  operation("getEntities", "Entities an app declares and can reach", EntitiesData, { parameters: [appParameter] }),
  (c) => c.json(c.var.app.apps.entities(param(c, "app"))),
);

const storageQuery = [
  { in: "query" as const, name: "kind", required: true, schema: { type: "string" as const, enum: ["kv", "sqlite"] } },
  { in: "query" as const, name: "name", schema: { type: "string" as const } },
  { in: "query" as const, name: "table", schema: { type: "string" as const } },
];

/**
 * `GET /api/apps/:app/storage?kind=kv|sqlite[&name=][&table=]` — up to 100 KV
 * entries, or SQLite tables (add `table` for rows). Omit `name` for the app's
 * default KV or database.
 */
export const GetStorage = ApplicationFactory.createHandlers(
  operation("getStorage", "Read an app's KV entries or SQLite tables and rows", StorageData, {
    parameters: [appParameter, ...storageQuery],
  }),
  async (c) => {
    const { apps, fleet } = c.var.app;
    c.var.app.requireReady();
    const app = param(c, "app");
    const { kind, name, table } = z.object({
      kind: z.enum(["kv", "sqlite"]), name: z.string().regex(/^[a-z0-9-]+$/).optional(), table: z.string().max(128).optional(),
    }).parse(c.req.query());
    apps.entities(app); // 404 for unknown apps
    if (name && !apps.resources(app).some((item) => item.name === name && item.kind === kind)) {
      throw new HttpError(404, "Resource not found.");
    }
    return c.json(await fleet.inspect({ app, kind, name, table }));
  },
);

/** `GET /api/apps/:app/objects` — up to 100 objects in the app's object storage. */
export const GetObjects = ApplicationFactory.createHandlers(
  operation("getObjects", "List an app's stored objects", ObjectsData, { parameters: [appParameter] }),
  async (c) => {
    c.var.app.requireReady();
    const app = param(c, "app");
    c.var.app.apps.entities(app);
    return c.json(await c.var.app.fleet.inspect({ app, kind: "objects" }));
  },
);

/** `GET /api/apps/:app/durable-objects` — Durable Object instances the app has created. */
export const GetDurableObjects = ApplicationFactory.createHandlers(
  operation("getDurableObjects", "List an app's Durable Object instances", DurableData, { parameters: [appParameter] }),
  async (c) => {
    c.var.app.requireReady();
    const app = param(c, "app");
    c.var.app.apps.entities(app);
    return c.json(await c.var.app.fleet.inspect({ app, kind: "durable" }));
  },
);

/** `GET /api/apps/:app/activity` — queue counters and recent workflows with their status. */
export const GetActivity = ApplicationFactory.createHandlers(
  operation("getActivity", "Queue and workflow activity for an app", ActivityData, { parameters: [appParameter] }),
  async (c) => {
    c.var.app.requireReady();
    const app = param(c, "app");
    c.var.app.apps.entities(app);
    return c.json(await c.var.app.fleet.inspect({ app, kind: "activity" }));
  },
);
