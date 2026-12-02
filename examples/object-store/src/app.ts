import type { Bindings } from "@darkspark/runtime/sdk";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import { z } from "zod";

const Stored = z.object({ key: z.string(), size: z.number().int(), etag: z.string() }).meta({ ref: "Stored" });
const Key = z.object({ key: z.string().min(1).max(200).meta({ description: "Object key", example: "notes.txt" }) });

export const app = new Hono<{ Bindings: Bindings }>();

app.put("/files/:key", describeRoute({
  operationId: "putFile", summary: "Store the request body",
  requestBody: { required: true, content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
  responses: { 201: { description: "Stored", content: { "application/json": { schema: resolver(Stored) } } } },
}), validator("param", Key), async (c) => {
  const { key } = c.req.valid("param");
  const { size, etag } = await c.env.R2.put(key, await c.req.arrayBuffer());
  return c.json({ key, size, etag }, 201);
});

app.get("/files/:key", describeRoute({
  operationId: "getFile", summary: "Download an object",
  responses: {
    200: { description: "The object's bytes", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
    404: { description: "Not found" },
  },
}), validator("param", Key), async (c) => {
  const object = await c.env.R2.get(c.req.valid("param").key);
  if (!object) return c.json({ error: "Not found." }, 404);
  return new Response(await object.arrayBuffer(), { headers: { etag: object.etag, "content-type": "application/octet-stream" } });
});

app.delete("/files/:key", describeRoute({
  operationId: "deleteFile", summary: "Delete an object", responses: { 204: { description: "Deleted" } },
}), validator("param", Key), async (c) => {
  await c.env.R2.delete(c.req.valid("param").key);
  return c.body(null, 204);
});
