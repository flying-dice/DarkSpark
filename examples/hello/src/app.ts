import type { Bindings } from "@darkspark/runtime/sdk";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import { z } from "zod";

const Greeting = z.object({ message: z.string(), path: z.string() }).meta({ ref: "Greeting" });

export const app = new Hono<{ Bindings: Bindings }>();

app.get(
  "/",
  describeRoute({
    operationId: "greet",
    summary: "Greet someone",
    responses: { 200: { description: "A greeting", content: { "application/json": { schema: resolver(Greeting) } } } },
  }),
  validator("query", z.object({ name: z.string().optional().meta({ description: "Who to greet", example: "Ada" }) })),
  (c) => c.json({ message: `Hello, ${c.req.valid("query").name ?? "world"}!`, path: c.req.path } satisfies z.infer<typeof Greeting>),
);
