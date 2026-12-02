import type { Bindings } from "@darkspark/runtime/sdk";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import { z } from "zod";

const Gateway = z.object({ via: z.string(), message: z.string() }).meta({ ref: "Gateway" });

export const app = new Hono<{ Bindings: Bindings }>();

/** Calls the `hello` app through the `GREETER` service binding (`darkspark.services` in package.json). */
app.get("/greet", describeRoute({
  operationId: "greet", summary: "Greet via the hello app",
  responses: { 200: { description: "Greeting from the upstream app", content: { "application/json": { schema: resolver(Gateway) } } } },
}), validator("query", z.object({ name: z.string().default("") })), async (c) => {
  const upstream = await c.env.SERVICES.get("GREETER").fetch(`http://greeter/?name=${encodeURIComponent(c.req.valid("query").name)}`);
  const { message } = (await upstream.json()) as { message: string };
  return c.json({ via: "service-gateway", message });
});
