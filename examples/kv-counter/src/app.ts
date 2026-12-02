import type { Bindings, KV } from "@darkspark/runtime/sdk";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import { z } from "zod";

const Count = z.object({ key: z.string(), count: z.number().int() }).meta({ ref: "Count" });
const Key = z.object({ key: z.string().min(1).max(100).meta({ description: "Counter name", example: "home" }) });

export const app = new Hono<{ Bindings: Bindings & { COUNTER: KV } }>();

const ok = (description: string) => ({ 200: { description, content: { "application/json": { schema: resolver(Count) } } } });
const read = async (kv: KV, key: string) => Number((await kv.get(key)) ?? 0);

app.get("/hits/:key", describeRoute({ operationId: "getCount", summary: "Read a counter", responses: ok("Current count") }),
  validator("param", Key),
  async (c) => {
    const { key } = c.req.valid("param");
    return c.json({ key, count: await read(c.env.COUNTER, key) });
  });

// KV reads and writes are separate calls, so concurrent hits can lose counts.
// Use a SQLite UPDATE (see sqlite-notes) when you need an atomic increment.
app.post("/hits/:key", describeRoute({ operationId: "hit", summary: "Count a hit", responses: ok("New count") }),
  validator("param", Key),
  async (c) => {
    const { key } = c.req.valid("param");
    const count = (await read(c.env.COUNTER, key)) + 1;
    await c.env.COUNTER.put(key, count);
    return c.json({ key, count });
  });

app.delete("/hits/:key", describeRoute({ operationId: "resetCount", summary: "Reset a counter", responses: { 204: { description: "Reset" } } }),
  validator("param", Key),
  async (c) => {
    await c.env.COUNTER.delete(c.req.valid("param").key);
    return c.body(null, 204);
  });
