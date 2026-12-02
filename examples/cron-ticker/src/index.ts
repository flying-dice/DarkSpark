import type { Handler } from "@darkspark/runtime/sdk";
import { type Env, app } from "./app.ts";

export default {
  fetch: app.fetch,

  /** Runs every minute (`darkspark.crons` in package.json). */
  async scheduled(event, env) {
    await env.TICKS.put("count", Number((await env.TICKS.get("count")) ?? 0) + 1);
    await env.TICKS.put("last", new Date(event.scheduledTime).toISOString());
  },
} satisfies Handler<Env["Bindings"]>;
