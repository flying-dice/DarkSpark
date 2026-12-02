import type { Bindings } from "@darkspark/runtime/sdk";
import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { z } from "zod";

const Time = z.object({ now: z.string().meta({ format: "date-time" }) }).meta({ ref: "Time" });

export const app = new Hono<{ Bindings: Bindings }>();

app.get("/api/time", describeRoute({
  operationId: "getTime", summary: "Server time",
  responses: { 200: { description: "Current time", content: { "application/json": { schema: resolver(Time) } } } },
}), (c) => c.json({ now: new Date().toISOString() }));

// Files under public/ are served before the Worker runs. Anything else falls
// back to the site's index page through the ASSETS binding.
app.notFound((c) => c.env.ASSETS.fetch(new Request(new URL("/", c.req.url), c.req.raw)));
