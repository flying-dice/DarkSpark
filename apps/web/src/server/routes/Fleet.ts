import ApplicationFactory from "../ApplicationFactory.ts";
import { FleetData } from "../schemas/index.ts";
import { operation } from "./http.ts";

/** `GET /api/fleet` — peer readiness, resource metrics, and the active router revision. */
export const GetFleet = ApplicationFactory.createHandlers(
  operation("getFleet", "Fleet peers and active router revision", FleetData),
  async (c) => {
    const { apps, fleet } = c.var.app;
    const [nodes, active] = await Promise.all([fleet.nodes(), apps.current()]);
    return c.json({ nodes, active, updatedAt: new Date().toISOString() });
  },
);
