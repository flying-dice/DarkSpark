import {
  HttpError, createResource, draft, history, listApps, provision, publishApp, resource, resources, rollback, saveDraft,
} from "./apps.mjs";

const type = { type: "string" };
const app = { app: type };
const operation = (name, description, properties, required, run) => ({
  name, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, run,
});
const tools = [
  operation("list_apps", "List apps visible to this token.", {}, [], (_, ctx) => listApps(ctx.scope)),
  operation("create_app", "Provision an app and issue an app token. Requires a fleet token.", { name: type }, ["name"], ({ name }, ctx) => {
    if (ctx.scope) throw new HttpError(403, "Administrator token required.");
    return provision(name);
  }),
  operation("read_project", "Read the working draft and named resources.", app, ["app"],
    ({ app }) => ({ project: draft(app), resources: resources(app) })),
  operation("write_file", "Add or edit a JS module or a text asset under public/.", { ...app, path: type, content: type }, ["app", "path", "content"], ({ app, path, content }) => {
    const current = draft(app);
    return saveDraft(app, { ...current, files: { ...current.files, [path]: content } });
  }),
  operation("remove_file", "Remove a non-entry file.", { ...app, path: type }, ["app", "path"], ({ app, path }) => {
    const current = draft(app);
    if (current.entry === path) throw new HttpError(400, "Choose a different entry first.");
    delete current.files[path];
    return saveDraft(app, current);
  }),
  operation("set_entry", "Select an entry JavaScript module.", { ...app, path: type }, ["app", "path"],
    ({ app, path }) => saveDraft(app, { ...draft(app), entry: path })),
  operation("create_resource", "Create named KV or SQLite storage.", { ...app, name: type, kind: { ...type, enum: ["kv", "sqlite"] } }, ["app", "name", "kind"],
    ({ app, ...values }) => createResource(app, values)),
  operation("bind_resource", "Set a resource binding alias in the draft.", { ...app, alias: type, name: type }, ["app", "alias", "name"], ({ app, alias, name }) => {
    const current = draft(app);
    return saveDraft(app, { ...current, bindings: { ...current.bindings, [alias]: name } });
  }),
  operation("bind_service", "Set an app-to-app service alias.", { ...app, alias: type, target: type }, ["app", "alias", "target"], ({ app, alias, target }) => {
    const current = draft(app);
    return saveDraft(app, { ...current, services: { ...current.services, [alias]: target } });
  }),
  operation("set_crons", "Set semicolon-separated UTC cron expressions, or clear them with an empty string.", { ...app, expressions: type }, ["app", "expressions"], ({ app, expressions }) =>
    saveDraft(app, { ...draft(app), crons: expressions.split(";").map((item) => item.trim()).filter(Boolean) })),
  operation("inspect_resource", "Read KV entries or list SQLite tables and rows.", { ...app, name: type, table: type }, ["app", "name"],
    ({ app, name, table }, ctx) => ctx.inspect({ app, ...resource(app, name), table })),
  operation("list_revisions", "List published app revisions.", app, ["app"], ({ app }) => history(app)),
  operation("deploy_app", "Publish an app's saved draft.", { ...app, label: type }, ["app", "label"], ({ app, label }, ctx) => {
    ctx.requireReady();
    return publishApp(app, { ...draft(app), label });
  }),
  operation("rollback_app", "Republish an earlier revision.", { ...app, id: type }, ["app", "id"], ({ app, id }, ctx) => {
    ctx.requireReady();
    return rollback(app, id);
  }),
];

const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];
const result = (id, value) => ({ jsonrpc: "2.0", id, result: value });
const error = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

export async function handleMcp(message, ctx) {
  const { id, method, params } = message;
  if (message.jsonrpc !== "2.0" || typeof method !== "string"
    || (id !== undefined && typeof id !== "string" && typeof id !== "number")) return error(null, -32600, "Invalid Request");
  if (id === undefined) return null;
  if (method === "initialize") return result(id, {
    protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
    serverInfo: { name: "celld-test", version: "1.0.0" }, capabilities: { tools: {} },
  });
  if (method === "ping") return result(id, {});
  if (method === "tools/list") return result(id, { tools: tools.map(({ run, ...metadata }) => metadata) });
  if (method !== "tools/call") return error(id, -32601, "Method not found");
  const selected = tools.find((item) => item.name === params?.name);
  const args = params?.arguments ?? {};
  if (!selected || !args || typeof args !== "object" || Array.isArray(args)
    || selected.inputSchema.required.some((key) => !Object.hasOwn(args, key))
    || Object.entries(args).some(([key, value]) => {
      const property = selected.inputSchema.properties[key];
      return !property || typeof value !== "string" || (property.enum && !property.enum.includes(value));
    })) return error(id, -32602, "Invalid tool name or arguments");
  try {
    if (ctx.scope && args.app && args.app !== ctx.scope) throw new HttpError(403, "Token is scoped to a different app.");
    const value = await selected.run(args, ctx);
    return result(id, { content: [{ type: "text", text: JSON.stringify(value) }] });
  } catch (failure) {
    if (!(failure instanceof HttpError)) console.error(failure);
    return result(id, { isError: true, content: [{ type: "text", text: failure instanceof HttpError ? failure.message : "Operation failed." }] });
  }
}
