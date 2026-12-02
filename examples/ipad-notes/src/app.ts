import type { Bindings, Database } from "@darkspark/runtime/sdk";
import type { Context } from "hono";
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import { z } from "zod";

/**
 * Notes, from the product requirements: plain text in folders, saved as it is
 * typed, pinned notes on top, deleted notes kept 30 days. The window uses the
 * private operations; agents get exactly four (list, read, create, append) and
 * can never edit, pin, move or delete.
 */

const limits = { body: 20_000, folder: 60, title: 120, search: 100, keepDays: 30 } as const;
const DAY = 86_400_000;

// ---- rules (shared by the window and agents, so a limit holds whoever changes the note) ----

/** Characters as a person sees them: an accented letter or an emoji is one. */
const segmenter = new Intl.Segmenter();
const length = (text: string) => { let n = 0; for (const _ of segmenter.segment(text)) n++; return n; };
const clip = (text: string, max: number) => {
  if (text.length <= max) return text;
  let out = ""; let n = 0;
  for (const { segment } of segmenter.segment(text)) { if (n++ === max) break; out += segment; }
  return out;
};
const lines = (body: string) => body.split(/\r\n|[\n\r\u2028\u2029]/).map((line) => line.trim()).filter(Boolean);
const titleOf = (body: string) => clip(lines(body)[0] ?? "", limits.title) || "New Note";
const previewOf = (body: string) => lines(body)[1] ?? "No additional text";
const isBlank = (body: string) => body.trim() === "";
const words = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10);

function checkFolder(raw: string, others: string[]): string | null {
  const name = raw.trim();
  if (!name) return "A folder needs a name.";
  if (length(name) > limits.folder) return `Use ${limits.folder} characters or fewer.`;
  if (["all notes", "recently deleted"].includes(name.toLowerCase())) return `“${name}” is already a place in Notes. Choose another name.`;
  if (others.some((other) => other.toLowerCase() === name.toLowerCase())) return `There is already a folder called “${name}”.`;
  return null;
}

// ---- schemas ----

const Folder = z.object({ id: z.number().int(), name: z.string() }).meta({ ref: "Folder" });
const Summary = z.object({
  id: z.number().int(), folder: z.number().int().meta({ description: "Folder id" }),
  title: z.string(), preview: z.string(), pinned: z.boolean(),
  edited: z.number().int().meta({ description: "Unix ms" }), deleted: z.number().int().nullable().meta({ description: "Unix ms, or null" }),
}).meta({ ref: "NoteSummary" });
const Board = z.object({ folders: z.array(Folder), notes: z.array(Summary) }).meta({ ref: "Board" });
const WindowNote = z.object({
  id: z.number().int(), folder: z.number().int(), text: z.string(), pinned: z.boolean(),
  edited: z.number().int(), deleted: z.number().int().nullable(),
}).meta({ ref: "WindowNote" });
const Ids = z.object({ ids: z.array(z.number().int()) }).meta({ ref: "SearchResult" });
const ErrorBody = z.object({ error: z.string() }).meta({ ref: "Error" });

const AgentSummary = z.object({
  id: z.number().int(), title: z.string(), preview: z.string(), folder: z.string(), pinned: z.boolean(),
  edited: z.string().meta({ description: "UTC, ISO 8601 with milliseconds" }),
}).meta({ ref: "AgentNoteSummary" });
const AgentNote = z.object({
  id: z.number().int(), title: z.string(), folder: z.string(), text: z.string(), pinned: z.boolean(), edited: z.string(),
}).meta({ ref: "AgentNote" });

const Id = z.object({ id: z.coerce.number().int() });
const json = (schema: z.ZodType) => ({ "application/json": { schema: resolver(schema) } });
const ok = (description: string, schema: z.ZodType) => ({ 200: { description, content: json(schema) }, 400: { description: "A sentence saying what's wrong", content: json(ErrorBody) } });
/** Bodies are checked here so every failure is one plain sentence, not a schema dump. */
const sentence = (result: { success: boolean; error?: readonly { message: string }[] }, c: Context) =>
  result.success ? undefined : c.json({ error: result.error?.[0]?.message ?? "That request wasn't understood." }, 400);

// ---- storage ----

interface Row { id: number; folder_id: number; body: string; pinned: number; edited: number; deleted: number | null }
const at = (y: number, m: number, d: number, h = 9, mi = 0) => Date.UTC(y, m - 1, d, h, mi);

/**
 * The sample notes, at the same offsets from "now" as the requirements' Swift
 * prototype (whose clock is 10:30 on 9 June 2026), re-anchored to 10:30 today
 * so a fresh install looks alive and Recently Deleted isn't swept at once.
 */
const sample: { folder: number; body: string; pinned?: boolean; edited: number; deleted?: number }[] = [
  { folder: 1, body: "Groceries\nOat milk, eggs, spinach, lemons\n\n- Sourdough from the market\n- Coffee beans (the dark roast)\n- Candles for Sunday", pinned: true, edited: at(2026, 6, 9, 9, 41) },
  { folder: 1, body: "Trip to Lisbon\nFlights Thursday 18:40, hotel near Alfama\n\nPack: adapter, walking shoes, the good camera.\nBook the tram 28 early, it gets crowded after ten.", edited: at(2026, 6, 8, 20, 5) },
  { folder: 2, body: "Standup notes\nBlocked on the API review until Wednesday\n\n- Ship the export fix\n- Ask Priya about the rollout window", pinned: true, edited: at(2026, 6, 9, 8, 15) },
  { folder: 3, body: "Sourdough starter\nFeed twice a day at 1:1:1 until it doubles in four hours.\n\nDiscard half before each feed.", edited: at(2026, 6, 6, 18, 30) },
  { folder: 2, body: "Quarterly goals\nFewer meetings, longer focus blocks\n\n1. Finish the migration\n2. Write the onboarding guide\n3. Mentor two people", edited: at(2026, 5, 28, 14, 0) },
  { folder: 1, body: "Book list\nThe Overstory, Piranesi, The Dispossessed", edited: at(2026, 4, 2, 21, 10) },
  { folder: 1, body: "Gift ideas for Sam\nA field notebook, good pencils, the print from the market", edited: at(2025, 12, 3, 19, 0) },
  { folder: 3, body: "Pancakes\nOne cup flour, one egg, one cup milk, a pinch of salt.", edited: at(2026, 6, 9, 7, 50) },
  { folder: 1, body: "Old shopping list\nBatteries, string, tape", edited: at(2026, 6, 3, 12, 0), deleted: at(2026, 6, 4, 9, 0) },
  { folder: 2, body: "Draft email to the landlord\nHi, the boiler has been making a noise since Monday.", edited: at(2026, 5, 18, 16, 20), deleted: at(2026, 5, 20, 9, 0) },
];

const prototypeClock = at(2026, 6, 9, 10, 30);
const today = () => Math.floor(Date.now() / DAY) * DAY + 10.5 * 3_600_000;

type Env = { Bindings: Bindings & { NOTES: Database } };
export const app = new Hono<Env>();

app.use("/api/*", async (c, next) => {
  const db = c.env.NOTES;
  // An earlier version of this example used a different `notes` table; it held only demo data.
  const columns = (await db.prepare("PRAGMA table_info(notes)").all<{ name: string }>()).results.map((column) => column.name);
  if (columns.length && !columns.includes("folder_id")) {
    await db.exec("DROP TABLE notes");
    await db.exec("DROP TABLE IF EXISTS meta");
  }
  await db.exec("CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)");
  await db.exec("CREATE UNIQUE INDEX IF NOT EXISTS folders_name ON folders (lower(name))");
  await db.exec("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, folder_id INTEGER NOT NULL, body TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL, deleted INTEGER)");
  await db.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  // Sample data is versioned: a new version replaces the earlier demo content. The request that manages to
  // insert the marker row is the one that seeds, so two first requests at once can't both do it.
  const claimed = await db.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('seed-v15', '1')").run();
  if (claimed.meta.rows_written > 0) {
    await db.exec("DELETE FROM notes");
    await db.exec("DELETE FROM folders");
    await db.exec("DELETE FROM sqlite_sequence WHERE name IN ('notes', 'folders')");
    for (const name of ["Notes", "Work", "Recipes"]) await db.prepare("INSERT INTO folders (name) VALUES (?)").bind(name).run();
    const anchor = today();
    for (const n of sample) {
      await db.prepare("INSERT INTO notes (folder_id, body, pinned, edited, deleted) VALUES (?, ?, ?, ?, ?)")
        .bind(n.folder, n.body, n.pinned ? 1 : 0, anchor + (n.edited - prototypeClock), n.deleted === undefined ? null : anchor + (n.deleted - prototypeClock)).run();
    }
  }
  await next();
});

const folders = async (db: Database) => (await db.prepare("SELECT id, name FROM folders ORDER BY id").all<{ id: number; name: string }>()).results;
const firstFolder = async (db: Database) => (await db.prepare("SELECT id, name FROM folders ORDER BY id LIMIT 1").first<{ id: number; name: string }>())!;
const getNote = (db: Database, id: number) => db.prepare("SELECT * FROM notes WHERE id = ?").bind(id).first<Row>();
const toWindow = (row: Row, folderIds: Set<number>, first: number) => ({
  id: row.id, folder: folderIds.has(row.folder_id) ? row.folder_id : first, text: row.body,
  pinned: row.pinned === 1, edited: row.edited, deleted: row.deleted,
});
/** Notes whose folder was deleted come back to the first folder. */
async function windowNote(db: Database, row: Row) {
  const list = await folders(db);
  return toWindow(row, new Set(list.map((f) => f.id)), list[0]!.id);
}
const gone = (c: Context, status: 404 | 409 | 400, error: string) => c.json({ error }, status);

// ---- the window (private) ----

app.get("/api/board", describeRoute({
  operationId: "getBoard", summary: "Folders and every note's summary, for the window (also sweeps old deleted notes)",
  responses: ok("The board", Board),
}), async (c) => {
  const db = c.env.NOTES;
  const now = Date.now();
  await db.prepare("DELETE FROM notes WHERE deleted IS NOT NULL AND deleted < ?").bind(now - limits.keepDays * DAY).run();
  await db.prepare("DELETE FROM notes WHERE deleted IS NULL AND trim(body, ' ' || char(9) || char(10) || char(13)) = '' AND edited < ?").bind(now - 3_600_000).run();
  const list = await folders(db);
  const ids = new Set(list.map((f) => f.id));
  // Only the head of each body is read: titles and previews come from its first lines.
  const { results } = await db.prepare(
    "SELECT id, folder_id, substr(body, 1, 2000) AS body, pinned, edited, deleted FROM notes WHERE trim(body, ' ' || char(9) || char(10) || char(13)) <> '' ORDER BY edited DESC LIMIT 2000",
  ).all<Row>();
  return c.json({
    folders: list,
    notes: results.map((row) => ({
      id: row.id, folder: ids.has(row.folder_id) ? row.folder_id : list[0]!.id, title: titleOf(row.body), preview: previewOf(row.body),
      pinned: row.pinned === 1, edited: row.edited, deleted: row.deleted,
    })),
  });
});

app.get("/api/search", describeRoute({
  operationId: "searchNotes", summary: "Ids of live notes containing every word, in any order",
  responses: ok("Matching ids", Ids),
}), validator("query", z.object({ q: z.string().max(400).default("") }), sentence), async (c) => {
  const terms = words(c.req.valid("query").q);
  if (!terms.length) return c.json({ ids: [] });
  const where = terms.map(() => "lower(body) LIKE ? ESCAPE '\\'").join(" AND ");
  const { results } = await c.env.NOTES.prepare(`SELECT id FROM notes WHERE deleted IS NULL AND ${where} ORDER BY edited DESC LIMIT 2000`)
    .bind(...terms.map((term) => `%${term.replace(/[\\%_]/g, "\\$&")}%`)).all<{ id: number }>();
  return c.json({ ids: results.map((row) => row.id) });
});

app.get("/api/notes/:id", describeRoute({
  operationId: "getNote", summary: "A note's whole text",
  responses: { ...ok("The note", WindowNote), 404: { description: "No such note", content: json(ErrorBody) } },
}), validator("param", Id), async (c) => {
  const row = await getNote(c.env.NOTES, c.req.valid("param").id);
  return row ? c.json(await windowNote(c.env.NOTES, row)) : gone(c, 404, "There is no such note.");
});

app.post("/api/notes", describeRoute({
  operationId: "createBlankNote", summary: "Start a note (blank notes are not kept: they vanish when left)",
  responses: { ...ok("The new note", WindowNote), 201: { description: "Created" } },
}), validator("json", z.object({ folder: z.number().int().optional() }), sentence), async (c) => {
  const db = c.env.NOTES;
  const list = await folders(db);
  const folder = list.find((f) => f.id === c.req.valid("json").folder) ?? list[0]!;
  const row = await db.prepare("INSERT INTO notes (folder_id, body, edited) VALUES (?, '', ?) RETURNING *").bind(folder.id, Date.now()).first<Row>();
  return c.json(await windowNote(db, row!), 201);
});

app.put("/api/notes/:id", describeRoute({
  operationId: "saveNote", summary: "Save a note's text (the edited time moves only when the text changed)",
  responses: { ...ok("The saved note", WindowNote), 404: { description: "No such note", content: json(ErrorBody) } },
}), validator("param", Id), validator("json", z.object({ text: z.string() }), sentence), async (c) => {
  const db = c.env.NOTES;
  const row = await getNote(db, c.req.valid("param").id);
  if (!row) return gone(c, 404, "There is no such note.");
  if (row.deleted !== null) return gone(c, 409, "A deleted note cannot be changed: recover it first.");
  const { text } = c.req.valid("json");
  if (length(text) > limits.body) return gone(c, 400, "A note holds 20,000 characters at most.");
  const next = await db.prepare("UPDATE notes SET body = ?, edited = ? WHERE id = ? RETURNING *")
    .bind(text, text === row.body ? row.edited : Date.now(), row.id).first<Row>();
  return c.json(await windowNote(db, next!));
});

app.post("/api/notes/:id/pin", describeRoute({
  operationId: "pinNote", summary: "Pin or unpin a note",
  responses: ok("The note", WindowNote),
}), validator("param", Id), validator("json", z.object({ pinned: z.boolean() }), sentence), async (c) => {
  const db = c.env.NOTES;
  const row = await getNote(db, c.req.valid("param").id);
  if (!row) return gone(c, 404, "There is no such note.");
  if (row.deleted !== null) return gone(c, 409, "A deleted note cannot be changed: recover it first.");
  const next = await db.prepare("UPDATE notes SET pinned = ? WHERE id = ? RETURNING *").bind(c.req.valid("json").pinned ? 1 : 0, row.id).first<Row>();
  return c.json(await windowNote(db, next!));
});

app.post("/api/notes/:id/move", describeRoute({
  operationId: "moveNote", summary: "Move a note to another folder (the edited time is kept)",
  responses: ok("The note", WindowNote),
}), validator("param", Id), validator("json", z.object({ folder: z.number().int() }), sentence), async (c) => {
  const db = c.env.NOTES;
  const row = await getNote(db, c.req.valid("param").id);
  if (!row) return gone(c, 404, "There is no such note.");
  if (row.deleted !== null) return gone(c, 409, "A deleted note cannot be changed: recover it first.");
  const { folder } = c.req.valid("json");
  if (!(await folders(db)).some((f) => f.id === folder)) return gone(c, 404, "There is no such folder.");
  const next = await db.prepare("UPDATE notes SET folder_id = ? WHERE id = ? RETURNING *").bind(folder, row.id).first<Row>();
  return c.json(await windowNote(db, next!));
});

app.post("/api/notes/:id/trash", describeRoute({
  operationId: "trashNote", summary: "Delete a note into Recently Deleted for 30 days (a blank note is removed for good)",
  responses: ok("The note, now deleted (or null when it was blank)", WindowNote.nullable()),
}), validator("param", Id), async (c) => {
  const db = c.env.NOTES;
  const row = await getNote(db, c.req.valid("param").id);
  if (!row) return gone(c, 404, "There is no such note.");
  if (row.deleted !== null) return c.json(await windowNote(db, row));
  if (isBlank(row.body)) { await db.prepare("DELETE FROM notes WHERE id = ?").bind(row.id).run(); return c.json(null); }
  const next = await db.prepare("UPDATE notes SET deleted = ?, pinned = 0 WHERE id = ? RETURNING *").bind(Date.now(), row.id).first<Row>();
  return c.json(await windowNote(db, next!));
});

app.post("/api/notes/:id/recover", describeRoute({
  operationId: "recoverNote", summary: "Recover a deleted note (into its folder, or the first when that folder is gone)",
  responses: ok("The note", WindowNote),
}), validator("param", Id), async (c) => {
  const db = c.env.NOTES;
  const row = await getNote(db, c.req.valid("param").id);
  if (!row) return gone(c, 404, "There is no such note.");
  const list = await folders(db);
  const folder = list.some((f) => f.id === row.folder_id) ? row.folder_id : list[0]!.id;
  const next = await db.prepare("UPDATE notes SET deleted = NULL, folder_id = ? WHERE id = ? RETURNING *").bind(folder, row.id).first<Row>();
  return c.json(await windowNote(db, next!));
});

app.delete("/api/notes/:id", describeRoute({
  operationId: "purgeNote", summary: "Delete forever: only a deleted note, or a blank one the person left",
  responses: { 204: { description: "Gone" }, 409: { description: "The note isn't deleted", content: json(ErrorBody) } },
}), validator("param", Id), async (c) => {
  const db = c.env.NOTES;
  const row = await getNote(db, c.req.valid("param").id);
  if (!row) return c.body(null, 204);
  if (row.deleted === null && !isBlank(row.body)) return gone(c, 409, "Only a deleted note can be deleted forever.");
  await db.prepare("DELETE FROM notes WHERE id = ?").bind(row.id).run();
  return c.body(null, 204);
});

app.post("/api/folders", describeRoute({
  operationId: "addFolder", summary: "Add a folder",
  responses: { ...ok("The folder", Folder), 201: { description: "Created" } },
}), validator("json", z.object({ name: z.string() }), sentence), async (c) => {
  const db = c.env.NOTES;
  const name = c.req.valid("json").name.trim();
  const problem = checkFolder(name, (await folders(db)).map((f) => f.name));
  if (problem) return gone(c, 400, problem);
  const folder = await db.prepare("INSERT INTO folders (name) VALUES (?) RETURNING id, name").bind(name).first<{ id: number; name: string }>();
  return c.json(folder, 201);
});

app.delete("/api/folders/:id", describeRoute({
  operationId: "deleteFolder", summary: "Delete a folder; its notes with text go to Recently Deleted (the first folder can't be deleted)",
  responses: { 204: { description: "Deleted" }, 409: { description: "The first folder stays", content: json(ErrorBody) } },
}), validator("param", Id), async (c) => {
  const db = c.env.NOTES;
  const { id } = c.req.valid("param");
  if (id === (await firstFolder(db)).id) return gone(c, 409, "The first folder can't be deleted.");
  const now = Date.now();
  await db.prepare("UPDATE notes SET deleted = ?, pinned = 0 WHERE folder_id = ? AND deleted IS NULL AND trim(body, ' ' || char(9) || char(10) || char(13)) <> ''").bind(now, id).run();
  await db.prepare("DELETE FROM notes WHERE folder_id = ? AND deleted IS NULL").bind(id).run();
  await db.prepare("DELETE FROM folders WHERE id = ?").bind(id).run();
  return c.body(null, 204);
});

// ---- agents: list, read, create, append. Nothing else. ----

const agentSummary = (row: Row, folderName: (id: number) => string) => ({
  id: row.id, title: titleOf(row.body), preview: previewOf(row.body), folder: folderName(row.folder_id),
  pinned: row.pinned === 1, edited: new Date(row.edited).toISOString(),
});
const folderNames = async (db: Database) => {
  const list = await folders(db);
  return { list, name: (id: number) => (list.find((f) => f.id === id) ?? list[0]!).name };
};
const findFolder = (list: { id: number; name: string }[], name: string) => list.find((f) => f.name.toLowerCase() === name.trim().toLowerCase());

app.get("/api/agent/notes", describeRoute({
  operationId: "list_notes", summary: "Agents: list notes, newest edit first (deleted notes are left out)",
  responses: ok("Note summaries", z.object({ notes: z.array(AgentSummary) })),
}), validator("query", z.object({
  folder: z.string().optional().meta({ description: "A folder's name, ignoring case" }),
  search: z.string().optional().meta({ description: "Notes containing every word, in any order (100 characters at most)" }),
}), sentence), async (c) => {
  const db = c.env.NOTES;
  const { folder, search } = c.req.valid("query");
  const { list, name } = await folderNames(db);
  const target = folder === undefined ? undefined : findFolder(list, folder);
  if (folder !== undefined && !target) return gone(c, 400, `There is no folder called “${folder}”.`);
  const terms = words(search ?? "");
  if (search && length(search.trim()) > limits.search) return gone(c, 400, `Search for ${limits.search} characters or fewer.`);
  const clauses = ["deleted IS NULL", "trim(body, ' ' || char(9) || char(10) || char(13)) <> ''"];
  const params: (string | number)[] = [];
  if (target) { clauses.push("folder_id = ?"); params.push(target.id); }
  for (const term of terms) { clauses.push("lower(body) LIKE ? ESCAPE '\\'"); params.push(`%${term.replace(/[\\%_]/g, "\\$&")}%`); }
  const { results } = await db.prepare(`SELECT id, folder_id, substr(body, 1, 2000) AS body, pinned, edited, deleted FROM notes WHERE ${clauses.join(" AND ")} ORDER BY edited DESC LIMIT 200`)
    .bind(...params).all<Row>();
  return c.json({ notes: results.map((row) => agentSummary(row, name)) });
});

app.get("/api/agent/notes/:id", describeRoute({
  operationId: "read_note", summary: "Agents: read a note (a deleted note reads as missing)",
  responses: { ...ok("The note", AgentNote), 404: { description: "No such note", content: json(ErrorBody) } },
}), validator("param", Id), async (c) => {
  const db = c.env.NOTES;
  const row = await getNote(db, c.req.valid("param").id);
  if (!row || row.deleted !== null) return gone(c, 404, "There is no such note.");
  const { name } = await folderNames(db);
  return c.json({ ...agentSummary(row, name), text: row.body });
});

app.post("/api/agent/notes", describeRoute({
  operationId: "create_note", summary: "Agents: create a note",
  responses: { ...ok("The new note's id and folder", z.object({ id: z.number().int(), folder: z.string() })), 201: { description: "Created" } },
}), validator("json", z.object({ text: z.string(), folder: z.string().optional() }), sentence), async (c) => {
  const db = c.env.NOTES;
  const { text, folder } = c.req.valid("json");
  const { list, name } = await folderNames(db);
  const target = folder === undefined ? list[0]! : findFolder(list, folder);
  if (!target) return gone(c, 400, `There is no folder called “${folder}”.`);
  if (isBlank(text)) return gone(c, 400, "A note needs some text.");
  if (length(text) > limits.body) return gone(c, 400, "A note holds 20,000 characters at most.");
  const row = await db.prepare("INSERT INTO notes (folder_id, body, edited) VALUES (?, ?, ?) RETURNING id, folder_id").bind(target.id, text, Date.now()).first<{ id: number; folder_id: number }>();
  return c.json({ id: row!.id, folder: name(row!.folder_id) }, 201);
});

app.post("/api/agent/notes/:id/append", describeRoute({
  operationId: "append_to_note", summary: "Agents: add a line to the end of a note (never replaces text)",
  responses: ok("The note's id and title", z.object({ id: z.number().int(), title: z.string() })),
}), validator("param", Id), validator("json", z.object({ text: z.string() }), sentence), async (c) => {
  const db = c.env.NOTES;
  const row = await getNote(db, c.req.valid("param").id);
  if (!row) return gone(c, 404, "There is no such note.");
  if (row.deleted !== null) return gone(c, 409, "A deleted note cannot be changed: recover it first.");
  const { text } = c.req.valid("json");
  if (isBlank(text)) return gone(c, 400, "There is nothing to add.");
  const joined = row.body + (row.body === "" || row.body.endsWith("\n") ? "" : "\n") + text;
  if (length(joined) > limits.body) return gone(c, 400, "A note holds 20,000 characters at most.");
  await db.prepare("UPDATE notes SET body = ?, edited = ? WHERE id = ?").bind(joined, Date.now(), row.id).run();
  return c.json({ id: row.id, title: titleOf(joined) });
});
