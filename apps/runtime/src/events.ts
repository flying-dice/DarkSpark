import { WorkerEntrypoint, WorkflowEntrypoint, type WorkflowStep } from "cloudflare:workers";
import { dispatchApp, readBundle, record } from "./bundles.ts";
import { matchesCron } from "./cron.ts";
import { addDeadLetter } from "./platform.ts";
import type { Ctx, Env } from "./types.ts";

interface QueueMessage {
  id: string;
  timestamp: number | string;
  attempts: number;
  body: { app: string; queue?: string; body: unknown };
  retry(options?: { delaySeconds?: number }): void;
  ack(): void;
}

/** Delivers queue, scheduled and workflow events into an app revision's isolate. */
export class FleetEventDispatch extends WorkerEntrypoint<Env> {
  async deliver(app: string, version: string | null, kind: string, payload: unknown) {
    const bundle = await readBundle(this.env, app, version);
    if (!bundle) throw new Error("App revision unavailable.");
    const target = dispatchApp(this.env, this.ctx as unknown as Ctx, app, bundle, [app], "FleetEvents");
    if (kind === "queue") return target.deliverQueue(payload);
    if (kind === "scheduled") return target.deliverScheduled(payload);
    if (kind === "workflow") return target.deliverWorkflowStep(payload);
    if (kind === "workflow-run") return target.runWorkflow(payload);
    throw new Error("Unknown event kind.");
  }
}

/**
 * Delivers fleet queue messages to apps, grouped by (app, queue). An app's
 * consumer settings decide retries; past `maxRetries` a message is
 * dead-lettered: kept in the app's dead-letter list and, when configured,
 * sent to its dead-letter queue.
 */
export async function dispatchQueue(batch: { messages: QueueMessage[] }, env: Env) {
  const groups = new Map<string, { app: string; queue: string; messages: QueueMessage[] }>();
  for (const message of batch.messages) {
    const { app, queue = "default" } = message.body;
    const key = `${app}\u0000${queue}`;
    if (!groups.has(key)) groups.set(key, { app, queue, messages: [] });
    groups.get(key)?.messages.push(message);
  }
  for (const { app, queue, messages } of groups.values()) {
    const counter = (name: string) => [`queue:${name}`, `queue:${queue}:${name}`];
    const bump = (counts: Record<string, number>) => record(env, app, Object.fromEntries(Object.entries(counts).flatMap(
      ([name, value]) => counter(name).map((key) => [key, value]))), { "queue:lastProcessedAt": Date.now(), [`queue:${queue}:lastProcessedAt`]: Date.now() });
    const bundle = await readBundle(env, app).catch(() => null);
    const consumer = queue === "default" ? { maxRetries: 3 } : bundle?.queues?.consumers?.[queue];
    const deadLetter = async (message: QueueMessage, reason: string) => {
      const target = consumer?.deadLetterQueue;
      try {
        if (target) await env.FLEET_QUEUE.send({ app, queue: target, body: message.body.body });
        await addDeadLetter(env, app, {
          queue, body: message.body.body, attempts: message.attempts, at: Date.now(), reason, ...(target ? { movedTo: target } : {}),
        });
        message.ack();
      } catch (error) {
        console.error(`App ${app} dead-letter failed`, error);
        message.retry({ delaySeconds: 30 });
      }
    };
    if (!bundle || !consumer) {
      for (const message of messages) await deadLetter(message, bundle ? "No consumer for this queue." : "App has no active deployment.");
      await bump({ dead: messages.length });
      continue;
    }
    const maxRetries = consumer.maxRetries ?? 3;
    let decisions: Record<string, { ack?: true; retry?: true; delaySeconds?: number }> = {};
    try {
      decisions = await env.FLEET_EVENT_DISPATCH.deliver(app, null, "queue", {
        queue,
        records: messages.map((message) => ({
          id: message.id, timestamp: Number(message.timestamp), body: message.body.body, attempts: message.attempts,
        })),
      });
    } catch (error) {
      console.error(`App ${app} queue delivery failed`, error);
    }
    let processed = 0;
    let retried = 0;
    let dead = 0;
    for (const message of messages) {
      const decision = decisions[message.id];
      if (decision?.ack) {
        message.ack();
        processed++;
      } else if (message.attempts > maxRetries) {
        await deadLetter(message, "Retries exhausted.");
        dead++;
      } else {
        message.retry(decision?.delaySeconds === undefined ? undefined : { delaySeconds: decision.delaySeconds });
        retried++;
      }
    }
    await bump({ processed, retried, dead });
  }
}

export async function dispatchSchedules(event: { scheduledTime: number }, env: Env) {
  let cursor: string | undefined;
  do {
    const page = await env.APP_BUNDLES.list({ prefix: "schedules/", cursor, limit: 100 });
    for (const { key } of page.objects) {
      const app = key.slice("schedules/".length);
      try {
        const object = await env.APP_BUNDLES.get(key);
        if (!object) continue;
        const { version, crons } = await object.json<{ version: string; crons: string[] }>();
        const due = crons.filter((cron) => matchesCron(cron, event.scheduledTime));
        if (!due.length || (await readBundle(env, app))?.version !== version) continue;
        for (const cron of due) {
          await env.FLEET_EVENT_DISPATCH.deliver(app, version, "scheduled", { cron, scheduledTime: event.scheduledTime });
        }
      } catch (error) {
        console.error(`App ${app} scheduled handler failed`, error);
      }
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

interface WorkflowPayload {
  app: string;
  version: string;
  steps: (string | { sleep: number })[];
  params: unknown;
}

export class FleetWorkflow extends WorkflowEntrypoint<Env> {
  override async run(event: { payload: unknown }, step: WorkflowStep) {
    const { app, version, steps, params } = event.payload as WorkflowPayload;
    let value = params;
    for (const [index, spec] of steps.entries()) {
      if (typeof spec === "object") await step.sleep(`sleep-${index}`, spec.sleep);
      else {
        value = await step.do(`${index}-${spec}`, () =>
          this.env.FLEET_EVENT_DISPATCH.deliver(app, version, "workflow", { name: spec, value }));
      }
    }
    return value;
  }
}

interface AppWorkflowPayload { app: string; version: string; binding: string; className: string; id: string; params: unknown }

type Signal =
  | { kind: "done"; output: unknown }
  | { kind: "result"; value: unknown }
  | { kind: "do"; name: string; config?: unknown }
  | { kind: "sleep"; name: string; duration: number | string }
  | { kind: "sleepUntil"; name: string; timestamp: number }
  | { kind: "event"; name: string; options: { type: string; timeout?: number | string } };

/**
 * Runs an app's own `WorkflowEntrypoint` class on a celld workflow. Each pass
 * replays the app's `run()` in its isolate with the steps recorded so far and
 * learns the next step; that step then runs as a real durable step here, so
 * retries, sleeps, events and results are celld's.
 */
export class FleetAppWorkflow extends WorkflowEntrypoint<Env> {
  override async run(event: { payload: unknown; timestamp?: Date; instanceId?: string }, step: WorkflowStep) {
    const { app, version, binding, className, id, params } = event.payload as AppWorkflowPayload;
    const appEvent = { payload: params, timestamp: event.timestamp ?? new Date(), instanceId: id, workflowName: binding };
    const journal: Record<string, { v: unknown }> = {};
    const replay = (execute?: string): Promise<Signal> =>
      this.env.FLEET_EVENT_DISPATCH.deliver(app, version, "workflow-run", { className, event: appEvent, journal, execute });
    for (let passes = 0; passes < 1024; passes++) {
      const signal = await replay();
      switch (signal.kind) {
        case "done":
          return signal.output;
        case "do": {
          const callback = async () => {
            const result = await replay(signal.name);
            if (result.kind !== "result") throw new Error(`Step ${signal.name} was not reached on replay; keep run() deterministic.`);
            return result.value;
          };
          const value = signal.config === undefined
            ? await step.do(signal.name, callback)
            : await (step.do as (name: string, config: unknown, callback: () => Promise<unknown>) => Promise<unknown>)(signal.name, signal.config, callback);
          journal[signal.name] = { v: value };
          break;
        }
        case "sleep":
          await step.sleep(signal.name, signal.duration as number);
          journal[signal.name] = { v: null };
          break;
        case "sleepUntil":
          await step.sleepUntil(signal.name, new Date(signal.timestamp));
          journal[signal.name] = { v: null };
          break;
        case "event":
          journal[signal.name] = { v: await step.waitForEvent(signal.name, signal.options) };
          break;
        default:
          throw new Error("Unexpected workflow signal.");
      }
    }
    throw new Error("Workflow exceeded 1024 steps.");
  }
}
