import type { Bindings } from "@darkspark/runtime/sdk";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import { z } from "zod";

export const Order = z.object({
  items: z.array(z.object({ price: z.number().nonnegative(), qty: z.number().int().positive() })).min(1),
}).meta({ ref: "Order" });
const Started = z.object({ id: z.string() }).meta({ ref: "Started" });
const Status = z.object({ status: z.string(), output: z.unknown().optional() }).passthrough().meta({ ref: "WorkflowStatus" });

export const app = new Hono<{ Bindings: Bindings }>();

/** Starts validate → price → sleep 1s → summarize; each step runs in `workflowStep` (index.ts). */
app.post("/orders", describeRoute({
  operationId: "startOrder", summary: "Start processing an order",
  responses: { 202: { description: "Workflow started", content: { "application/json": { schema: resolver(Started) } } } },
}), validator("json", Order), async (c) => {
  const instance = await c.env.WORKFLOW.create({
    steps: ["validate", "price", { sleep: 1000 }, "summarize"],
    params: c.req.valid("json"),
  });
  return c.json({ id: instance.id }, 202);
});

app.get("/orders/:id", describeRoute({
  operationId: "getOrder", summary: "Workflow status and output",
  responses: { 200: { description: "Status", content: { "application/json": { schema: resolver(Status) } } } },
}), validator("param", z.object({ id: z.string().regex(/^[\w-]{1,40}$/) })), async (c) =>
  c.json(await c.env.WORKFLOW.get(c.req.valid("param").id).status()));
