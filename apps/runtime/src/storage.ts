import { DurableObject } from "cloudflare:workers";
import { encodeResponse, loadWorker, readBundle } from "./bundles.ts";
import type { Bundle, Env, WireRequest } from "./types.ts";

/** One cell per (app, resource): KV or SQLite storage, and facets for app Durable Objects. */
export class FleetAppStorage extends DurableObject<Env> {
  read(key: string) { return this.ctx.storage.get(key); }
  async write(key: string, value: unknown) { await this.ctx.storage.put(key, value); }
  async remove(key: string) { await this.ctx.storage.delete(key); }

  async bump(counters: Record<string, number>, times: Record<string, number> = {}) {
    const current = (await this.ctx.storage.get(Object.keys(counters))) as Map<string, number>;
    const next: Record<string, number> = { ...times };
    for (const [key, delta] of Object.entries(counters)) next[key] = (current.get(key) ?? 0) + delta;
    await this.ctx.storage.put(next);
  }

  async append(key: string, item: unknown, max: number) {
    const list = ((await this.ctx.storage.get(key)) ?? []) as unknown[];
    list.push(item);
    await this.ctx.storage.put(key, list.slice(-max));
  }

  /** KV values are plain strings; a value with metadata or a TTL is wrapped in an envelope. */
  #unwrap(stored: unknown): { value: unknown; metadata?: unknown; expiration?: number } | null {
    if (stored == null) return null;
    if (typeof stored === "object" && (stored as { __kv?: number }).__kv === 1) {
      const { v, m, e } = stored as { v: string; m?: unknown; e?: number };
      return e !== undefined && e <= Date.now() / 1000 ? null : { value: v, metadata: m, expiration: e };
    }
    // Internal cells (activity counters, lists) store structured values; app KV values are strings.
    return { value: stored };
  }

  async kvGet(key: string) {
    const entry = this.#unwrap(await this.ctx.storage.get(key));
    return entry && { value: typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value), metadata: entry.metadata ?? null };
  }

  async kvPut(key: string, value: string, options: { expirationTtl?: number; expiration?: number; metadata?: unknown } = {}) {
    const { expirationTtl, expiration, metadata } = options;
    if (expirationTtl !== undefined && (!Number.isFinite(expirationTtl) || expirationTtl < 60)) {
      throw new TypeError("KV expirationTtl must be at least 60 seconds.");
    }
    if (metadata !== undefined && JSON.stringify(metadata).length > 1024) throw new TypeError("KV metadata is limited to 1024 bytes.");
    const e = expirationTtl !== undefined ? Math.floor(Date.now() / 1000 + expirationTtl) : expiration;
    await this.ctx.storage.put(key, e === undefined && metadata === undefined ? value : { __kv: 1, v: value, m: metadata, e });
  }

  async kvList({ prefix = "", limit = 1000, cursor }: { prefix?: string; limit?: number; cursor?: string }) {
    const size = Math.min(Math.max(Math.trunc(limit) || 1000, 1), 1000);
    const page = [...await this.ctx.storage.list({ prefix, limit: size + 1, ...(cursor ? { startAfter: cursor } : {}) })];
    const complete = page.length <= size;
    const keys = page.slice(0, size).flatMap(([name, stored]) => {
      const entry = this.#unwrap(stored);
      return entry ? [{ name, ...(entry.expiration !== undefined ? { expiration: entry.expiration } : {}),
        ...(entry.metadata !== undefined ? { metadata: entry.metadata } : {}) }] : [];
    });
    return { keys, list_complete: complete, ...(complete ? {} : { cursor: page[size - 1]?.[0] }) };
  }

  /** Runs statements in one transaction: all succeed or none apply (D1 `batch`). */
  sqlBatch(statements: { statement: string; parameters: unknown[] }[]) {
    return this.ctx.storage.transactionSync(() => statements.map(({ statement, parameters }) => this.sql(statement, parameters)));
  }

  sql(statement: string, parameters: unknown[]) {
    const cursor = this.ctx.storage.sql.exec(statement, ...parameters);
    const columns: string[] = cursor.columnNames;
    const rows = cursor.toArray();
    return { columns, rows, rowsRead: cursor.rowsRead, rowsWritten: cursor.rowsWritten };
  }

  async inspect(kind: string, table?: string) {
    if (kind === "kv") {
      const { keys } = await this.kvList({ limit: 100 });
      return { entries: await Promise.all(keys.map(async ({ name }) => [name, this.#unwrap(await this.ctx.storage.get(name))?.value])) };
    }
    const tables: string[] = this.ctx.storage.sql.exec(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND lower(name) NOT GLOB 'sqlite_*' " +
      "AND lower(name) NOT GLOB '_cf_*' AND lower(name) NOT GLOB '_litestream_*' ORDER BY name",
    ).toArray().map(({ name }: { name: string }) => name);
    if (table === undefined) return { tables };
    if (!tables.includes(table)) throw new Error("Table not found.");
    return { tables, ...this.sql(`SELECT * FROM "${table.replaceAll('"', '""')}" LIMIT 100`, []) };
  }

  /** Streaming facet call from the broker; see `FleetAppResources.fetch`. */
  override async fetch(request: Request): Promise<Response> {
    const [className, id] = JSON.parse(request.headers.get("x-fleet-facet") ?? "[]") as [string, string];
    const bundle = await readBundle(this.env, this.ctx.id.name ?? "", request.headers.get("x-fleet-version"));
    if (!bundle || !className || !id) return new Response("App revision unavailable.", { status: 502 });
    const headers = new Headers(request.headers);
    headers.delete("x-fleet-facet");
    headers.delete("x-fleet-version");
    const facet = await this.#facet(className, id, bundle);
    return facet.fetch(new Request(request.url, { method: request.method, headers, body: request.body }));
  }

  async #facet(className: string, id: string, bundle: Bundle) {
    const name = JSON.stringify([className, id]);
    const key = `facet:${name}`;
    const previous = await this.ctx.storage.get(key);
    if (previous !== bundle.version) {
      if (previous !== undefined) this.ctx.facets.abort(name, "App revision changed");
      await this.ctx.storage.put(key, bundle.version);
    }
    return this.ctx.facets.get(name, () => ({
      class: loadWorker(this.env, this.ctx.id.name, bundle).getDurableObjectClass(className), id,
    }));
  }

  async facet(className: string, id: string, bundle: Bundle, input: WireRequest) {
    const facet = await this.#facet(className, id, bundle);
    const { url, ...init } = input;
    return encodeResponse(await facet.fetch(new Request(url, init as RequestInit)));
  }
}
