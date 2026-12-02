import { DurableObject, WorkflowEntrypoint, type WorkflowStep } from "cloudflare:workers";
import type {
  Bindings, DurableObjectNamespace, Handler, MessageBatch, Queue, WorkerLoader, WorkflowBinding,
} from "@darkspark/runtime/sdk";

type Env = Bindings & {
  COUNTERS: DurableObjectNamespace;
  ORDERS: WorkflowBinding<{ items: { price: number; qty: number }[] }>;
  JOBS: Queue<{ task: string; fail?: boolean }>;
  LOADER: WorkerLoader;
};

/** A Durable Object reached through a namespace binding. */
export class Counter extends DurableObject {
  override async fetch() {
    const value = ((await this.ctx.storage.get("value")) as number | undefined ?? 0) + 1;
    await this.ctx.storage.put("value", value);
    return Response.json({ value });
  }
}

/** Totals an order, waits for approval, then records it. */
export class OrderWorkflow extends WorkflowEntrypoint<Env> {
  override async run(event: { payload: unknown }, step: WorkflowStep) {
    const { items } = event.payload as { items: { price: number; qty: number }[] };
    const total = await step.do("total", async () => items.reduce((sum, item) => sum + item.price * item.qty, 0));
    await step.sleep("cool-off", 500);
    const approval = (await step.waitForEvent("approval", { type: "approved", timeout: "1 hour" })) as { payload?: { by?: string } };
    return step.do("record", async () => {
      await this.env.KV.put(`order:${total}`, String(approval.payload?.by ?? "unknown"));
      return { total, approvedBy: approval.payload?.by ?? "unknown" };
    });
  }
}

const json = (value: unknown, status = 200) => Response.json(value, { status });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const [route, id] = url.pathname.split("/").filter(Boolean);

    if (route === "counter") return env.COUNTERS.getByName(id ?? "main").fetch(request);

    if (route === "orders" && request.method === "POST") {
      const instance = await env.ORDERS.create({ id, params: await request.json() as { items: { price: number; qty: number }[] } });
      return json({ id: instance.id }, 201);
    }
    if (route === "orders" && id && url.searchParams.has("approve")) {
      await (await env.ORDERS.get(id)).sendEvent({ type: "approved", payload: { by: url.searchParams.get("approve") } });
      return json({ sent: true });
    }
    if (route === "orders" && id) return json(await (await env.ORDERS.get(id)).status());

    if (route === "jobs" && request.method === "POST") {
      await env.JOBS.send(await request.json() as { task: string; fail?: boolean });
      return json({ queued: true }, 202);
    }
    if (route === "jobs") return json({ done: await env.KV.get("jobs:done", "json"), dead: await env.KV.get("jobs:dead", "json") });

    // A Dynamic Worker: code supplied at runtime, run in its own isolate.
    if (route === "dynamic") {
      const worker = env.LOADER.get("greeter-v1", () => ({
        compatibilityDate: "2026-01-01",
        mainModule: "greeter.js",
        modules: { "greeter.js": "export default { fetch(request, env) { return new Response(`${env.GREETING}, ${new URL(request.url).searchParams.get('name') ?? 'world'}!`); } };" },
        env: { GREETING: "Hello from a Dynamic Worker" },
      }));
      return worker.getEntrypoint().fetch(request);
    }
    return json({ routes: ["/counter/:name", "POST /orders/:id", "/orders/:id[?approve=name]", "POST /jobs", "/jobs", "/dynamic?name="] });
  },

  async queue(batch: MessageBatch<{ task: string; fail?: boolean }>, env) {
    for (const message of batch.messages) {
      const key = batch.queue === "jobs-dead" ? "jobs:dead" : "jobs:done";
      if (batch.queue === "jobs" && message.body.fail) {
        message.retry();
        continue;
      }
      const list = ((await env.KV.get(key, "json")) as string[] | null) ?? [];
      await env.KV.put(key, JSON.stringify([...list, message.body.task]));
      message.ack();
    }
  },
} satisfies Handler<Env>;
