/**
 * Workflow instances, named queues and dead letters for apps. Shared by the
 * per-app broker (`FleetAppResources`) and the control service's
 * `/__fleet-storage` endpoint.
 */
import { readBundle, record } from "./bundles.ts";
import type { Bundle, Env } from "./types.ts";

const instanceId = /^[\w-]{1,36}$/;

/** FNV-1a, so a binding name maps to a short stable token inside an instance ID. */
function token(value: string): string {
  let hash = 0x811c9dc5;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, "0");
}

export function appWorkflowKey(app: string, binding: string, id: unknown): string {
  if (typeof id !== "string" || !instanceId.test(id)) throw new TypeError("Workflow instance IDs use 1–36 letters, digits, - or _.");
  return `${app.length}-${app}-${token(binding)}-${id}`;
}

function workflowClass(bundle: Bundle, binding: string): string {
  const className = bundle.workflows?.[binding];
  if (!className) throw new Error(`No workflow binding ${binding}.`);
  return className;
}

export async function startWorkflow(env: Env, app: string, bundle: Bundle, binding: string, options: { id?: unknown; params?: unknown } = {}) {
  const className = workflowClass(bundle, binding);
  const id = options.id === undefined ? crypto.randomUUID() : options.id;
  if (JSON.stringify(options.params ?? null).length > 1024 * 1024) throw new TypeError("Workflow params are limited to 1 MiB.");
  await env.FLEET_APP_WORKFLOW.create({
    id: appWorkflowKey(app, binding, id),
    params: { app, version: bundle.version, binding, className, id, params: options.params ?? null },
  });
  try {
    await env.APP_STORAGE.getByName(`${app}:meta`).append("instances", { binding, id, createdAt: Date.now() }, 100);
  } catch (error) {
    console.error(`App ${app} workflow record failed`, error);
  }
  return id as string;
}

const actions = new Set(["status", "pause", "resume", "terminate", "restart", "sendEvent"]);

export async function workflowAction(env: Env, app: string, bundle: Bundle, binding: string, id: unknown, action: string, argument?: unknown) {
  workflowClass(bundle, binding);
  if (!actions.has(action)) throw new TypeError("Unknown workflow action.");
  const instance = await env.FLEET_APP_WORKFLOW.get(appWorkflowKey(app, binding, id));
  if (action === "sendEvent") {
    const event = argument as { type?: unknown; payload?: unknown } | null;
    if (!event || typeof event.type !== "string" || !/^[\w.-]{1,100}$/.test(event.type)) throw new TypeError("An event needs a type.");
    await instance.sendEvent({ type: event.type, payload: event.payload });
    return null;
  }
  const result = await (instance[action as "status"])();
  return action === "status" ? result : null;
}

export async function listInstances(env: Env, app: string) {
  const entries = new Map((await env.APP_STORAGE.getByName(`${app}:meta`).inspect("kv")).entries as [string, unknown][]);
  const recorded = (entries.get("instances") ?? []) as { binding: string; id: string; createdAt: number }[];
  return Promise.all(recorded.slice().reverse().map(async ({ binding, id, createdAt }) => {
    let status: unknown = { status: "unknown" };
    try {
      status = await (await env.FLEET_APP_WORKFLOW.get(appWorkflowKey(app, binding, id))).status();
    } catch { /* the instance may have expired */ }
    return { binding, id, createdAt: new Date(createdAt).toISOString(), status };
  }));
}

export interface OutgoingMessage { body: unknown; delaySeconds?: number }

export async function publish(env: Env, app: string, allowed: string[], queue: string, messages: OutgoingMessage[]) {
  if (!allowed.includes(queue)) throw new Error(`Queue ${queue} is not declared by this app.`);
  if (!Array.isArray(messages) || !messages.length || messages.length > 100) throw new TypeError("Send 1–100 messages at a time.");
  for (const { delaySeconds } of messages) {
    if (delaySeconds !== undefined && (!Number.isInteger(delaySeconds) || delaySeconds < 0 || delaySeconds > 86_400)) {
      throw new TypeError("delaySeconds must be 0–86400.");
    }
  }
  await env.FLEET_QUEUE.sendBatch(messages.map(({ body, delaySeconds }) => ({ body: { app, queue, body }, delaySeconds })));
  await record(env, app, { "queue:sent": messages.length, [`queue:${queue}:sent`]: messages.length },
    { "queue:lastSentAt": Date.now(), [`queue:${queue}:lastSentAt`]: Date.now() });
}

export interface DeadLetter { queue: string; body: unknown; attempts: number; at: number; reason: string; movedTo?: string }

export async function deadLetters(env: Env, app: string): Promise<DeadLetter[]> {
  const entries = new Map((await env.APP_STORAGE.getByName(`${app}:meta`).inspect("kv")).entries as [string, unknown][]);
  return (entries.get("deadLetters") ?? []) as DeadLetter[];
}

export async function addDeadLetter(env: Env, app: string, letter: DeadLetter) {
  await env.APP_STORAGE.getByName(`${app}:meta`).append("deadLetters", letter, 200);
}

/** Send dead letters back to the queue they came from, then clear the list. */
export async function redrive(env: Env, app: string) {
  const bundle = await readBundle(env, app);
  if (!bundle) throw new Error("App has no active deployment.");
  const letters = await deadLetters(env, app);
  const consumed = Object.keys(bundle.queues?.consumers ?? {});
  const kept: DeadLetter[] = [];
  let sent = 0;
  for (const letter of letters) {
    if (!consumed.includes(letter.queue)) {
      kept.push(letter);
      continue;
    }
    await env.FLEET_QUEUE.send({ app, queue: letter.queue, body: letter.body });
    sent++;
  }
  await env.APP_STORAGE.getByName(`${app}:meta`).write("deadLetters", kept);
  return { redriven: sent, kept: kept.length };
}

export async function clearDeadLetters(env: Env, app: string) {
  await env.APP_STORAGE.getByName(`${app}:meta`).write("deadLetters", []);
}
