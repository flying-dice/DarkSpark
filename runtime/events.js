import { WorkflowEntrypoint } from "cloudflare:workers";

export class FleetEventDispatch extends WorkerEntrypoint {
  async deliver(app, version, kind, payload) {
    const bundle = await readBundle(this.env, app, version);
    if (!bundle) throw new Error("App revision unavailable.");
    const target = dispatchApp(this.env, this.ctx, app, bundle, [app], "FleetEvents");
    if (kind === "queue") return target.deliverQueue(payload);
    if (kind === "scheduled") return target.deliverScheduled(payload);
    if (kind === "workflow") return target.deliverWorkflowStep(payload);
    throw new Error("Unknown event kind.");
  }
}

async function dispatchQueue(batch, env) {
  const groups = new Map();
  for (const message of batch.messages) {
    const { app } = message.body;
    if (!groups.has(app)) groups.set(app, []);
    groups.get(app).push(message);
  }
  for (const [app, messages] of groups) {
    try {
      const decisions = await env.FLEET_EVENT_DISPATCH.deliver(app, null, "queue", messages.map((message) => ({
        id: message.id, timestamp: Number(message.timestamp), body: message.body.body, attempts: message.attempts,
      })));
      for (const message of messages) {
        const decision = decisions[message.id];
        if (decision?.retry) message.retry({ delaySeconds: decision.delaySeconds });
        else if (decision?.ack) message.ack();
        else message.retry();
      }
    } catch (error) {
      console.error(`App ${app} queue delivery failed`, error);
      for (const message of messages) message.retry();
    }
  }
}

async function dispatchSchedules(event, env) {
  let cursor;
  do {
    const page = await env.APP_BUNDLES.list({ prefix: "schedules/", cursor, limit: 100 });
    for (const { key } of page.objects) {
      const app = key.slice("schedules/".length);
      try {
        const { version, crons } = await (await env.APP_BUNDLES.get(key)).json();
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

export class FleetWorkflow extends WorkflowEntrypoint {
  async run(event, step) {
    const { app, version, steps, params } = event.payload;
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
