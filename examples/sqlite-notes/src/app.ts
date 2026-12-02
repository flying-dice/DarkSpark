import type { Bindings, Database } from "@darkspark/runtime/sdk";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import { z } from "zod";

const Note = z.object({ id: z.number().int(), text: z.string(), created: z.number().int().meta({ description: "Unix ms" }) }).meta({ ref: "Note" });
const NewNote = z.object({ text: z.string().trim().min(1).max(1000) }).meta({ ref: "NewNote" });
const Notes = z.object({ notes: z.array(Note) }).meta({ ref: "Notes" });

export const app = new Hono<{ Bindings: Bindings & { NOTES: Database } }>();

app.use(async (c, next) => {
  await c.env.NOTES.exec("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, created INTEGER NOT NULL)");
  await next();
});

app.get("/notes", describeRoute({
  operationId: "listNotes", summary: "List the 50 newest notes",
  responses: { 200: { description: "Notes", content: { "application/json": { schema: resolver(Notes) } } } },
}), async (c) => {
  const { results } = await c.env.NOTES.prepare("SELECT * FROM notes ORDER BY id DESC LIMIT 50").all<z.infer<typeof Note>>();
  return c.json({ notes: results });
});

app.post("/notes", describeRoute({
  operationId: "createNote", summary: "Add a note",
  responses: { 201: { description: "Created", content: { "application/json": { schema: resolver(Note) } } } },
}), validator("json", NewNote), async (c) => {
  const note = await c.env.NOTES.prepare("INSERT INTO notes (text, created) VALUES (?, ?) RETURNING *")
    .bind(c.req.valid("json").text, Date.now()).first<z.infer<typeof Note>>();
  return c.json(note, 201);
});

app.delete("/notes/:id", describeRoute({
  operationId: "deleteNote", summary: "Delete a note", responses: { 204: { description: "Deleted" } },
}), validator("param", z.object({ id: z.coerce.number().int() })), async (c) => {
  await c.env.NOTES.prepare("DELETE FROM notes WHERE id = ?").bind(c.req.valid("param").id).run();
  return c.body(null, 204);
});
