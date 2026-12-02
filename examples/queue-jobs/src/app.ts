import type { Bindings, KV } from "@darkspark/runtime/sdk";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import { z } from "zod";

export const Job = z.object({ task: z.string().min(1).max(200), queuedAt: z.number().int() }).meta({ ref: "Job" });
const NewJob = z.object({ task: Job.shape.task }).meta({ ref: "NewJob" });
const Status = z.object({
  processed: z.number().int(),
  last: Job.extend({ doneAt: z.number().int() }).nullable(),
}).meta({ ref: "Status" });

export type Env = { Bindings: Bindings & { JOBS: KV } };
export const app = new Hono<Env>();

app.post("/jobs", describeRoute({
  operationId: "enqueueJob", summary: "Enqueue a job",
  responses: { 202: { description: "Queued", content: { "application/json": { schema: resolver(z.object({ queued: z.string() })) } } } },
}), validator("json", NewJob), async (c) => {
  const { task } = c.req.valid("json");
  await c.env.QUEUE.send({ task, queuedAt: Date.now() } satisfies z.infer<typeof Job>);
  return c.json({ queued: task }, 202);
});

app.get("/status", describeRoute({
  operationId: "getStatus", summary: "Jobs processed so far",
  responses: { 200: { description: "Progress", content: { "application/json": { schema: resolver(Status) } } } },
}), async (c) => c.json({
  processed: Number((await c.env.JOBS.get("processed")) ?? 0),
  last: await c.env.JOBS.get("last", "json"),
}));
