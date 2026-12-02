import type { Handler } from "@darkspark/runtime/sdk";
import { type Env, type Job, app } from "./app.ts";
import type { z } from "zod";

export default {
  fetch: app.fetch,

  /** Records each job as processed. */
  async queue(batch, env) {
    for (const message of batch.messages) {
      const job = message.body as z.infer<typeof Job>;
      await env.JOBS.put("last", JSON.stringify({ ...job, doneAt: Date.now() }));
      await env.JOBS.put("processed", Number((await env.JOBS.get("processed")) ?? 0) + 1);
    }
  },
} satisfies Handler<Env["Bindings"]>;
