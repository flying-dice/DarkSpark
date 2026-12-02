import type { Bindings } from "@darkspark/runtime/sdk";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import { z } from "zod";

export const Message = z.object({ from: z.string(), text: z.string(), at: z.number().int() }).meta({ ref: "Message" });
const Messages = z.object({ messages: z.array(Message) }).meta({ ref: "Messages" });
const NewMessage = z.object({ from: z.string().max(40).default("anonymous"), text: z.string().min(1).max(1000) }).meta({ ref: "NewMessage" });
const Room = z.object({ name: z.string().regex(/^[\w-]+$/).meta({ description: "Room name", example: "lobby" }) });

export const app = new Hono<{ Bindings: Bindings }>();

const messages = { 200: { description: "The room's last 100 messages", content: { "application/json": { schema: resolver(Messages) } } } };

// Both routes forward to the Room Durable Object (see room.ts) for that name.
app.get("/rooms/:name", describeRoute({ operationId: "readRoom", summary: "Read a room", responses: messages }),
  validator("param", Room),
  (c) => c.env.OBJECTS.get("Room", c.req.valid("param").name).fetch(c.req.raw));

app.post("/rooms/:name", describeRoute({ operationId: "postMessage", summary: "Post a message", responses: messages }),
  validator("param", Room), validator("json", NewMessage),
  (c) => c.env.OBJECTS.get("Room", c.req.valid("param").name).fetch(new Request(c.req.url, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(c.req.valid("json")),
  })));
