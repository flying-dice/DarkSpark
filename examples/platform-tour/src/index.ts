import type { Bindings, Database, Handler, KV } from "@darkspark/runtime/sdk";

type Env = Bindings & { GREETING: string; API_KEY?: string; CACHE: KV; LEDGER: Database };

const json = (value: unknown, status = 200) => Response.json(value, { status });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const route = url.pathname.split("/").filter(Boolean)[0] ?? "";

    // Variables and secrets are plain strings on `env`. Report whether the secret is set, never its value.
    if (route === "env") return json({ greeting: env.GREETING, hasSecret: typeof env.API_KEY === "string" });

    // KV: metadata, expiry, listing and bulk reads.
    if (route === "kv") {
      await env.CACHE.put("user:ada", "Ada", { metadata: { role: "admin" } });
      await env.CACHE.put("user:grace", "Grace", { expirationTtl: 3600 });
      await env.CACHE.put("other", "x");
      return json({
        meta: await env.CACHE.getWithMetadata("user:ada"),
        users: (await env.CACHE.list({ prefix: "user:" })).keys.map((key) => ({ name: key.name, ttl: key.expiration !== undefined })),
        many: [...(await env.CACHE.get(["user:ada", "user:grace", "missing"])).entries()],
      });
    }

    // D1: a batch is atomic, so a failing statement rolls back the whole thing.
    if (route === "d1") {
      await env.LEDGER.exec("CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, amount INTEGER NOT NULL CHECK (amount >= 0))");
      await env.LEDGER.exec("DELETE FROM entries");
      const ok = await env.LEDGER.batch([
        env.LEDGER.prepare("INSERT INTO entries (amount) VALUES (?)").bind(5),
        env.LEDGER.prepare("INSERT INTO entries (amount) VALUES (?)").bind(7),
        env.LEDGER.prepare("SELECT SUM(amount) AS total FROM entries"),
      ]);
      let rolledBack = false;
      try {
        await env.LEDGER.batch([
          env.LEDGER.prepare("INSERT INTO entries (amount) VALUES (?)").bind(100),
          env.LEDGER.prepare("INSERT INTO entries (amount) VALUES (?)").bind(-1),
        ]);
      } catch {
        rolledBack = true;
      }
      const after = await env.LEDGER.prepare("SELECT COUNT(*) AS n FROM entries").first<{ n: number }>();
      return json({ total: ok[2]?.results[0], rolledBack, rows: after?.n });
    }

    // R2: metadata on write, head, and prefix/delimiter listing.
    if (route === "r2") {
      await env.R2.put("docs/a.txt", "alpha", { httpMetadata: { contentType: "text/plain" }, customMetadata: { owner: "ada" } });
      await env.R2.put("docs/b.txt", "beta");
      await env.R2.put("top.txt", "top");
      const head = await env.R2.head("docs/a.txt");
      const flat = await env.R2.list({ prefix: "docs/" });
      const tree = await env.R2.list({ delimiter: "/" });
      return json({
        head: head && { size: head.size, type: head.httpMetadata?.contentType, custom: head.customMetadata },
        flat: flat.objects.map((object) => object.key),
        tree: { files: tree.objects.map((object) => object.key), folders: tree.delimitedPrefixes },
      });
    }

    return json({ routes: ["/env", "/kv", "/d1", "/r2"] });
  },
} satisfies Handler<Env>;
