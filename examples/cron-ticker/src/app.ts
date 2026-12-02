import type { Bindings, KV } from "@darkspark/runtime/sdk";
import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { z } from "zod";

const Ticks = z.object({ ticks: z.number().int(), last: z.string().nullable() }).meta({ ref: "Ticks" });

export type Env = { Bindings: Bindings & { TICKS: KV } };
export const app = new Hono<Env>();

app.get("/", describeRoute({
  operationId: "getTicks", summary: "How many times the schedule has fired",
  responses: { 200: { description: "Tick count and the last scheduled time", content: { "application/json": { schema: resolver(Ticks) } } } },
}), async (c) => c.json({
  ticks: Number((await c.env.TICKS.get("count")) ?? 0),
  last: (await c.env.TICKS.get("last")) as string | null,
}));
