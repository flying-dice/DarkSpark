import { readBundle, workflowKey } from "./bundles.ts";
import { clearDeadLetters, deadLetters, listInstances, publish, redrive, startWorkflow, workflowAction } from "./platform.ts";
import { queueNames } from "./bundles.ts";
import type { Env } from "./types.ts";

export interface InspectInput {
  app: string;
  kind: string;
  name?: string;
  table?: string;
  binding?: string;
  id?: string;
  action?: string;
  params?: unknown;
  event?: unknown;
  queue?: string;
  body?: unknown;
}

const appName = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

async function entries(env: Env, cell: string): Promise<[string, unknown][]> {
  return (await env.APP_STORAGE.getByName(cell).inspect("kv")).entries as [string, unknown][];
}

/**
 * Read-only views of an app's data for the control service. Kinds:
 * `kv` and `sqlite` (default cells when `name` is omitted), `objects`,
 * `durable`, and `activity` (queue counters and workflow status).
 */
export async function inspect(env: Env, input: InspectInput): Promise<unknown> {
  const { app, kind, name, table } = input;
  if (!appName.test(app)) throw new Error("Invalid app.");

  // Control actions for the console and MCP; they act on the active revision.
  if (["workflow-start", "workflow-action", "queue-send"].includes(kind)) {
    const bundle = await readBundle(env, app);
    if (!bundle) throw new Error("App has no active deployment.");
    if (kind === "workflow-start") {
      return { id: await startWorkflow(env, app, bundle, String(input.binding), { id: input.id, params: input.params }) };
    }
    if (kind === "workflow-action") {
      return { result: await workflowAction(env, app, bundle, String(input.binding), input.id, String(input.action), input.event) };
    }
    await publish(env, app, queueNames(bundle), String(input.queue), [{ body: input.body }]);
    return { sent: 1 };
  }
  if (kind === "dead-letters") return { deadLetters: await deadLetters(env, app) };
  if (kind === "dead-letters-redrive") return redrive(env, app);
  if (kind === "dead-letters-clear") {
    await clearDeadLetters(env, app);
    return { cleared: true };
  }
  if (kind === "instances") return { instances: await listInstances(env, app) };

  if (kind === "kv" || kind === "sqlite") {
    const cell = name ? `${app}:${kind}:${name}` : `${app}:${kind === "sqlite" ? "sql" : "kv"}`;
    return env.APP_STORAGE.getByName(cell).inspect(kind, table);
  }

  if (kind === "objects") {
    const page = await env.APP_OBJECTS.list({ prefix: `${app}/`, limit: 100 });
    return {
      objects: page.objects.map(({ key, size, uploaded }) => ({
        key: key.slice(app.length + 1), size, uploaded: uploaded ? new Date(uploaded).toISOString() : null,
      })),
      truncated: page.truncated,
    };
  }

  if (kind === "durable") {
    return {
      objects: (await entries(env, app)).flatMap(([key, version]) => {
        if (!key.startsWith("facet:")) return [];
        const [className, id] = JSON.parse(key.slice("facet:".length)) as [string, string];
        return [{ className, id, version: String(version) }];
      }),
    };
  }

  if (kind === "activity") {
    const meta = new Map(await entries(env, `${app}:meta`));
    const count = (key: string) => Number(meta.get(key) ?? 0);
    const stamp = (key: string) => (meta.has(key) ? new Date(Number(meta.get(key))).toISOString() : null);
    const recorded = (meta.get("workflows") ?? []) as { id: string; createdAt: number; steps: unknown[] }[];
    const workflows = await Promise.all(recorded.slice().reverse().map(async ({ id, createdAt, steps }) => {
      try {
        const instance = await env.FLEET_WORKFLOW.get(workflowKey(app, id));
        return { id, createdAt: new Date(createdAt).toISOString(), steps, status: await instance.status() };
      } catch {
        return { id, createdAt: new Date(createdAt).toISOString(), steps, status: { status: "unknown" } };
      }
    }));
    const bundle = await readBundle(env, app);
    const names = [...new Set([...(bundle ? queueNames(bundle) : []), ...[...meta.keys()].flatMap((key) => {
      const match = /^queue:(.+):sent$/.exec(key);
      return match?.[1] ? [match[1]] : [];
    })])].sort();
    return {
      queue: {
        sent: count("queue:sent"), processed: count("queue:processed"), retried: count("queue:retried"),
        lastSentAt: stamp("queue:lastSentAt"), lastProcessedAt: stamp("queue:lastProcessedAt"),
      },
      queues: names.map((queue) => ({
        name: queue,
        consumer: bundle?.queues?.consumers?.[queue] ?? null,
        sent: count(`queue:${queue}:sent`), processed: count(`queue:${queue}:processed`),
        retried: count(`queue:${queue}:retried`), deadLettered: count(`queue:${queue}:dead`),
        lastSentAt: stamp(`queue:${queue}:lastSentAt`), lastProcessedAt: stamp(`queue:${queue}:lastProcessedAt`),
      })),
      deadLetters: ((meta.get("deadLetters") ?? []) as unknown[]).length,
      loaderRequests: count("loader:requests"),
      workflows,
      instances: await listInstances(env, app),
    };
  }

  throw new Error("Unknown inspection kind.");
}
