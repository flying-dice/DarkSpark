import ApplicationFactory from "../ApplicationFactory.ts";
import {
  DeadLettersData, InstancesData, SendMessageData, StartWorkflowData, WorkflowEventData, looseObject,
} from "../schemas/index.ts";
import { appParameter, operation, param, pathParameter, readJson } from "./http.ts";

const bindingParameter = pathParameter("binding");
const idParameter = pathParameter("id");
const queueParameter = pathParameter("queue");
const actionParameter = { ...pathParameter("action"), schema: { type: "string" as const, enum: ["pause", "resume", "terminate", "restart"] } };

/** Runs a control action against the app's active revision in the fleet. */
const control = async (c: { var: { app: import("../Application.ts").Application } }, app: string, input: Record<string, unknown>) => {
  c.var.app.requireReady();
  c.var.app.apps.entities(app);
  return c.var.app.fleet.inspect({ app, ...input });
};

/** `GET /api/apps/:app/workflows` — recent instances of the app's workflow bindings, with status. */
export const ListInstances = ApplicationFactory.createHandlers(
  operation("listInstances", "List workflow instances", InstancesData, { parameters: [appParameter] }),
  async (c) => c.json(await control(c, param(c, "app"), { kind: "instances" })),
);

/** `POST /api/apps/:app/workflows/:binding/instances` — start an instance. */
export const StartWorkflow = ApplicationFactory.createHandlers(
  operation("startWorkflow", "Start a workflow instance", looseObject, {
    status: 201, request: StartWorkflowData, parameters: [appParameter, bindingParameter],
  }),
  async (c) => {
    const { id, params } = (await readJson(c)) as { id?: unknown; params?: unknown };
    return c.json(await control(c, param(c, "app"), { kind: "workflow-start", binding: param(c, "binding"), id, params }), 201);
  },
);

/** `GET /api/apps/:app/workflows/:binding/instances/:id` — instance status. */
export const GetInstance = ApplicationFactory.createHandlers(
  operation("getInstance", "Read a workflow instance's status", looseObject, { parameters: [appParameter, bindingParameter, idParameter] }),
  async (c) => c.json(await control(c, param(c, "app"), {
    kind: "workflow-action", binding: param(c, "binding"), id: param(c, "id"), action: "status",
  })),
);

/** `POST /api/apps/:app/workflows/:binding/instances/:id/:action` — pause, resume, terminate or restart. */
export const ControlInstance = ApplicationFactory.createHandlers(
  operation("controlInstance", "Pause, resume, terminate or restart a workflow instance", looseObject, {
    parameters: [appParameter, bindingParameter, idParameter, actionParameter],
  }),
  async (c) => c.json(await control(c, param(c, "app"), {
    kind: "workflow-action", binding: param(c, "binding"), id: param(c, "id"), action: param(c, "action"),
  })),
);

/** `POST /api/apps/:app/workflows/:binding/instances/:id/events` — deliver an event to `step.waitForEvent`. */
export const SendWorkflowEvent = ApplicationFactory.createHandlers(
  operation("sendWorkflowEvent", "Send an event to a workflow instance", looseObject, {
    request: WorkflowEventData, parameters: [appParameter, bindingParameter, idParameter],
  }),
  async (c) => c.json(await control(c, param(c, "app"), {
    kind: "workflow-action", binding: param(c, "binding"), id: param(c, "id"), action: "sendEvent", event: await readJson(c),
  })),
);

/** `POST /api/apps/:app/queues/:queue/messages` — publish a message to one of the app's queues. */
export const SendQueueMessage = ApplicationFactory.createHandlers(
  operation("sendQueueMessage", "Send a message to an app queue", looseObject, {
    status: 202, request: SendMessageData, parameters: [appParameter, queueParameter],
  }),
  async (c) => {
    const { body } = (await readJson(c)) as { body?: unknown };
    return c.json(await control(c, param(c, "app"), { kind: "queue-send", queue: param(c, "queue"), body }), 202);
  },
);

/** `GET /api/apps/:app/dead-letters` — messages that ran out of retries or had no consumer. */
export const ListDeadLetters = ApplicationFactory.createHandlers(
  operation("listDeadLetters", "List dead-lettered queue messages", DeadLettersData, { parameters: [appParameter] }),
  async (c) => c.json(await control(c, param(c, "app"), { kind: "dead-letters" })),
);

/** `POST /api/apps/:app/dead-letters/redrive` — send dead letters back to their queues. */
export const RedriveDeadLetters = ApplicationFactory.createHandlers(
  operation("redriveDeadLetters", "Redrive dead-lettered messages", looseObject, { parameters: [appParameter] }),
  async (c) => c.json(await control(c, param(c, "app"), { kind: "dead-letters-redrive" })),
);

/** `DELETE /api/apps/:app/dead-letters` */
export const ClearDeadLetters = ApplicationFactory.createHandlers(
  operation("clearDeadLetters", "Discard dead-lettered messages", looseObject, { parameters: [appParameter] }),
  async (c) => c.json(await control(c, param(c, "app"), { kind: "dead-letters-clear" })),
);
