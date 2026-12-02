import { HttpError } from "../errors.ts";
import type { AppService, ProjectInput } from "./AppService.ts";
import type { FleetService } from "./FleetService.ts";

type Args = Record<string, string>;
interface Property { type: "string"; enum?: string[] }
interface Tool {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, Property>; required: string[]; additionalProperties: false };
  run: (args: Args) => unknown;
}

interface Message { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Record<string, unknown> }
const versions = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
const result = (id: unknown, value: unknown) => ({ jsonrpc: "2.0", id, result: value });
const failure = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

const string: Property = { type: "string" };

/** Stateless MCP (Streamable HTTP) tools for agents to build and deploy apps. */
export class McpService {
  readonly #tools: Tool[];

  constructor(
    apps: AppService,
    private readonly fleet: FleetService,
    private readonly requireReady: () => void,
  ) {
    const op = (name: string, description: string, properties: Record<string, Property>, required: string[],
      run: Tool["run"]): Tool => ({
      name, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, run,
    });
    const app = { app: string };
    const draft = (name: string) => apps.draft(name) as ProjectInput & {
      entry?: string; files: Record<string, string>; bindings: Record<string, string>;
      services: Record<string, string>; vars?: Record<string, string>;
      durableObjects?: Record<string, string>; workflows?: Record<string, string>;
      queues?: { producers?: Record<string, string>; consumers?: Record<string, { maxRetries?: number; deadLetterQueue?: string }> };
      loaders?: string[];
    };
    const parse = (text: string | undefined, label: string): unknown => {
      if (text === undefined || text === "") return undefined;
      try {
        return JSON.parse(text);
      } catch {
        throw new HttpError(400, `${label} must be JSON.`);
      }
    };
    const control = (appName: string, input: Record<string, unknown>) => {
      this.requireReady();
      apps.entities(appName);
      return fleet.inspect({ app: appName, ...input });
    };
    const queuesOf = (current: ReturnType<typeof draft>) => ({
      producers: { ...current.queues?.producers }, consumers: { ...current.queues?.consumers },
    });
    this.#tools = [
      op("list_apps", "List all apps.", {}, [], () => apps.list()),
      op("create_app", "Provision an app.", { name: string }, ["name"], ({ name }) => apps.provision(name)),
      op("read_project", "Read the working draft and named resources.", app, ["app"],
        ({ app }) => ({ project: draft(app!), resources: apps.resources(app!) })),
      op("write_file", "Add or edit a JS module or a text asset under public/.", { ...app, path: string, content: string },
        ["app", "path", "content"], ({ app, path, content }) => {
          const current = draft(app!);
          return apps.saveDraft(app!, { ...current, files: { ...current.files, [path!]: content! } });
        }),
      op("remove_file", "Remove a non-entry file.", { ...app, path: string }, ["app", "path"], ({ app, path }) => {
        const current = draft(app!);
        if (current.entry === path) throw new HttpError(400, "Choose a different entry first.");
        delete current.files[path!];
        return apps.saveDraft(app!, current);
      }),
      op("set_entry", "Select an entry JavaScript module.", { ...app, path: string }, ["app", "path"],
        ({ app, path }) => apps.saveDraft(app!, { ...draft(app!), entry: path })),
      op("create_resource", "Create named KV or SQLite storage.",
        { ...app, name: string, kind: { ...string, enum: ["kv", "sqlite"] } }, ["app", "name", "kind"],
        ({ app, ...values }) => apps.createResource(app!, values)),
      op("bind_resource", "Set a resource binding alias in the draft.", { ...app, alias: string, name: string },
        ["app", "alias", "name"], ({ app, alias, name }) => {
          const current = draft(app!);
          return apps.saveDraft(app!, { ...current, bindings: { ...current.bindings, [alias!]: name! } });
        }),
      op("bind_service", "Set an app-to-app service alias.", { ...app, alias: string, target: string },
        ["app", "alias", "target"], ({ app, alias, target }) => {
          const current = draft(app!);
          return apps.saveDraft(app!, { ...current, services: { ...current.services, [alias!]: target! } });
        }),
      op("set_crons", "Set semicolon-separated UTC cron expressions, or clear them with an empty string.",
        { ...app, expressions: string }, ["app", "expressions"], ({ app, expressions }) =>
          apps.saveDraft(app!, {
            ...draft(app!), crons: expressions!.split(";").map((item) => item.trim()).filter(Boolean),
          })),
      op("set_var", "Set a plain-text environment variable (env.NAME) in the draft; deploy to apply.",
        { ...app, name: string, value: string }, ["app", "name", "value"], ({ app, name, value }) => {
          const current = draft(app!);
          return apps.saveDraft(app!, { ...current, vars: { ...current.vars, [name!]: value! } });
        }),
      op("remove_var", "Remove an environment variable from the draft; deploy to apply.", { ...app, name: string },
        ["app", "name"], ({ app, name }) => {
          const current = draft(app!);
          const vars = { ...current.vars };
          delete vars[name!];
          return apps.saveDraft(app!, { ...current, vars });
        }),
      op("list_secrets", "List secret names (values are never returned).", app, ["app"], ({ app }) => apps.secrets(app!)),
      op("set_secret", "Set a secret (env.NAME). Rolls the active revision so it takes effect immediately.",
        { ...app, name: string, value: string }, ["app", "name", "value"], ({ app, name, value }) => {
          this.requireReady();
          return apps.setSecret(app!, name!, value);
        }),
      op("delete_secret", "Delete a secret and roll the active revision.", { ...app, name: string }, ["app", "name"],
        async ({ app, name }) => {
          this.requireReady();
          await apps.deleteSecret(app!, name!);
          return { deleted: name };
        }),
      op("invoke_app", "Send a test request to the app's deployed Worker. `path` is relative to the app, e.g. /items.",
        { ...app, path: string, method: { ...string, enum: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] }, body: string },
        ["app", "path"], ({ app, path, method, body }) => {
          this.requireReady();
          return fleet.invoke({ path: `/apps/${app}${path!.startsWith("/") ? path : `/${path}`}`, method, body });
        }),
      op("list_objects", "List the app's R2-style objects (env.R2).", app, ["app"], ({ app }) => {
        this.requireReady();
        return fleet.inspect({ app, kind: "objects" });
      }),
      op("list_durable_objects", "List the app's Durable Object instances.", app, ["app"], ({ app }) => {
        this.requireReady();
        return fleet.inspect({ app, kind: "durable" });
      }),
      op("read_activity", "Read queue counters and recent workflow instances with their status.", app, ["app"], ({ app }) => {
        this.requireReady();
        return fleet.inspect({ app, kind: "activity" });
      }),
      op("bind_durable_object", "Bind a Durable Object namespace (env.ALIAS.getByName(name)) to an exported class in the draft.",
        { ...app, alias: string, className: string }, ["app", "alias", "className"], ({ app, alias, className }) => {
          const current = draft(app!);
          return apps.saveDraft(app!, { ...current, durableObjects: { ...current.durableObjects, [alias!]: className! } });
        }),
      op("bind_workflow", "Bind a Workflows binding (env.ALIAS.create()) to an exported WorkflowEntrypoint class in the draft.",
        { ...app, alias: string, className: string }, ["app", "alias", "className"], ({ app, alias, className }) => {
          const current = draft(app!);
          return apps.saveDraft(app!, { ...current, workflows: { ...current.workflows, [alias!]: className! } });
        }),
      op("bind_queue_producer", "Bind a queue producer (env.ALIAS.send()) to a named queue in the draft.",
        { ...app, alias: string, queue: string }, ["app", "alias", "queue"], ({ app, alias, queue }) => {
          const current = draft(app!);
          const queues = queuesOf(current);
          queues.producers[alias!] = queue!;
          return apps.saveDraft(app!, { ...current, queues });
        }),
      op("set_queue_consumer", "Make the app's queue() handler consume a queue. maxRetries is a number string; deadLetterQueue names another queue.",
        { ...app, queue: string, maxRetries: string, deadLetterQueue: string }, ["app", "queue"], ({ app, queue, maxRetries, deadLetterQueue }) => {
          const current = draft(app!);
          const queues = queuesOf(current);
          queues.consumers[queue!] = {
            ...(maxRetries ? { maxRetries: Number(maxRetries) } : {}), ...(deadLetterQueue ? { deadLetterQueue } : {}),
          };
          return apps.saveDraft(app!, { ...current, queues });
        }),
      op("remove_queue_consumer", "Stop consuming a queue.", { ...app, queue: string }, ["app", "queue"], ({ app, queue }) => {
        const current = draft(app!);
        const queues = queuesOf(current);
        delete queues.consumers[queue!];
        return apps.saveDraft(app!, { ...current, queues });
      }),
      op("bind_worker_loader", "Add a Worker Loader binding (Dynamic Workers: env.ALIAS.get(id, getCode)).", { ...app, alias: string },
        ["app", "alias"], ({ app, alias }) => {
          const current = draft(app!);
          return apps.saveDraft(app!, { ...current, loaders: [...new Set([...(current.loaders ?? []), alias!])] });
        }),
      op("remove_binding", "Remove a binding alias of any kind (resource, service, Durable Object, workflow, queue producer, loader) from the draft.",
        { ...app, alias: string }, ["app", "alias"], ({ app, alias }) => {
          const current = draft(app!);
          const without = <T>(map: Record<string, T> | undefined) => Object.fromEntries(Object.entries(map ?? {}).filter(([key]) => key !== alias));
          const queues = queuesOf(current);
          return apps.saveDraft(app!, {
            ...current, bindings: without(current.bindings), services: without(current.services),
            durableObjects: without(current.durableObjects), workflows: without(current.workflows),
            queues: { ...queues, producers: without(queues.producers) }, loaders: (current.loaders ?? []).filter((name) => name !== alias),
          });
        }),
      op("list_workflow_instances", "List recent workflow instances with their status.", app, ["app"],
        ({ app }) => control(app!, { kind: "instances" })),
      op("start_workflow", "Start a workflow instance. params is JSON; id is optional.", { ...app, binding: string, id: string, params: string },
        ["app", "binding"], ({ app, binding, id, params }) =>
          control(app!, { kind: "workflow-start", binding, id: id || undefined, params: parse(params, "params") })),
      op("workflow_action", "Read status of, pause, resume, terminate or restart a workflow instance.",
        { ...app, binding: string, id: string, action: { ...string, enum: ["status", "pause", "resume", "terminate", "restart"] } },
        ["app", "binding", "id", "action"], ({ app, binding, id, action }) => control(app!, { kind: "workflow-action", binding, id, action })),
      op("send_workflow_event", "Send an event to an instance waiting in step.waitForEvent. payload is JSON.",
        { ...app, binding: string, id: string, type: string, payload: string }, ["app", "binding", "id", "type"],
        ({ app, binding, id, type, payload }) => control(app!, {
          kind: "workflow-action", binding, id, action: "sendEvent", event: { type, payload: parse(payload, "payload") },
        })),
      op("send_queue_message", "Publish a message to one of the app's queues. body is JSON.", { ...app, queue: string, body: string },
        ["app", "queue", "body"], ({ app, queue, body }) => control(app!, { kind: "queue-send", queue, body: parse(body, "body") })),
      op("list_dead_letters", "List messages that ran out of retries or had no consumer.", app, ["app"],
        ({ app }) => control(app!, { kind: "dead-letters" })),
      op("redrive_dead_letters", "Send dead letters back to the queues they came from.", app, ["app"],
        ({ app }) => control(app!, { kind: "dead-letters-redrive" })),
      op("clear_dead_letters", "Discard all dead letters.", app, ["app"], ({ app }) => control(app!, { kind: "dead-letters-clear" })),
      op("inspect_default_storage", "Read the app's default KV entries (kind kv) or SQLite tables (kind sqlite, optional table).",
        { ...app, kind: { ...string, enum: ["kv", "sqlite"] }, table: string }, ["app", "kind"],
        ({ app, kind, table }) => control(app!, { kind, table })),
      op("inspect_resource", "Read KV entries or list SQLite tables and rows.", { ...app, name: string, table: string },
        ["app", "name"], ({ app, name, table }) => fleet.inspect({ app, ...apps.resource(app!, name!), table })),
      op("list_specs", "List the OpenAPI/AsyncAPI documents attached to an app.", app, ["app"], ({ app }) => apps.specs(app!)),
      op("set_spec", "Attach or replace an OpenAPI 3.x or AsyncAPI 2/3 document (JSON or YAML text) shown in the console.",
        { ...app, name: string, content: string }, ["app", "name", "content"],
        ({ app, name, content }) => apps.setSpec(app!, name!, { content }).info),
      op("remove_spec", "Remove an attached API document.", { ...app, name: string }, ["app", "name"],
        ({ app, name }) => { apps.removeSpec(app!, name!); return { removed: name }; }),
      op("list_revisions", "List published app revisions.", app, ["app"], ({ app }) => apps.history(app!)),
      op("deploy_app", "Publish an app's saved draft.", { ...app, label: string }, ["app", "label"], ({ app, label }) => {
        this.requireReady();
        return apps.publish(app!, { ...draft(app!), label });
      }),
      op("rollback_app", "Republish an earlier revision.", { ...app, id: string }, ["app", "id"], ({ app, id }) => {
        this.requireReady();
        return apps.rollback(app!, id!);
      }),
    ];
  }

  /** Handle one JSON-RPC message. Returns null for notifications (HTTP 202). */
  async handle(message: Message) {
    const { id, method, params } = message;
    if (message.jsonrpc !== "2.0" || typeof method !== "string"
      || (id !== undefined && typeof id !== "string" && typeof id !== "number")) return failure(null, -32600, "Invalid Request");
    if (id === undefined) return null;
    if (method === "initialize") {
      const requested = params?.protocolVersion as (typeof versions)[number];
      return result(id, {
        protocolVersion: versions.includes(requested) ? requested : versions[0],
        serverInfo: { name: "darkspark", version: "1.0.0" }, capabilities: { tools: {} },
      });
    }
    if (method === "ping") return result(id, {});
    if (method === "tools/list") return result(id, { tools: this.#tools.map(({ run, ...metadata }) => metadata) });
    if (method !== "tools/call") return failure(id, -32601, "Method not found");
    const selected = this.#tools.find((item) => item.name === params?.name);
    const args = params?.arguments ?? {};
    if (!selected || !args || typeof args !== "object" || Array.isArray(args)
      || selected.inputSchema.required.some((key) => !Object.hasOwn(args, key))
      || Object.entries(args).some(([key, value]) => {
        const property = selected.inputSchema.properties[key];
        return !property || typeof value !== "string" || (property.enum && !property.enum.includes(value));
      })) return failure(id, -32602, "Invalid tool name or arguments");
    try {
      const value = await selected.run(args as Args);
      return result(id, { content: [{ type: "text", text: JSON.stringify(value) }] });
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      return result(id, {
        isError: true, content: [{ type: "text", text: error instanceof HttpError ? error.message : "Operation failed." }],
      });
    }
  }
}
