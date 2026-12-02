import { WorkerEntrypoint } from "cloudflare:workers";
import { dispatchApp, encodeResponse, readAsset, readBundle, record, workflowKey } from "./bundles.ts";
import { type OutgoingMessage, publish, startWorkflow, workflowAction } from "./platform.ts";
import type { Env, ObjectMetadata, ResourceProps, StorageStub, WireRequest } from "./types.ts";

type WorkflowStepSpec = string | { sleep: number };

interface LoadedCode {
  mainModule: string;
  modules: Record<string, unknown>;
  compatibilityDate?: unknown;
  compatibilityFlags?: unknown[];
  env?: unknown;
}

export function validFacet(className: unknown, name: unknown) {
  if (typeof className !== "string" || !/^[A-Za-z_$][\w$]*$/.test(className)
    || typeof name !== "string" || !name || new TextEncoder().encode(JSON.stringify([className, name])).length > 200) {
    throw new TypeError("Invalid Durable Object class or name.");
  }
}

/**
 * The broker every app isolate talks to: named KV/SQLite cells, objects,
 * assets, Durable Object facets, service bindings, queues and workflows.
 * Bound per app revision through `ctx.props`.
 */
export class FleetAppResources extends WorkerEntrypoint<Env, ResourceProps> {
  cell(name: string): StorageStub { return this.env.APP_STORAGE.getByName(`${this.ctx.props.app}:${name}`); }

  namedCell(kind: "kv" | "sqlite", name?: string) {
    if (!name) return this.cell(kind === "sqlite" ? "sql" : kind);
    if (!Object.values(this.ctx.props.bindings).some((item) => item.name === name && item.kind === kind)) {
      throw new Error("Resource is not bound to this revision.");
    }
    return this.cell(`${kind}:${name}`);
  }

  kvRead(key: unknown, name?: string) { return this.namedCell("kv", name).read(String(key)); }
  kvWrite(key: unknown, value: unknown, name?: string) { return this.namedCell("kv", name).write(String(key), value); }
  kvGet(key: unknown, name?: string) { return this.namedCell("kv", name).kvGet(String(key)); }
  kvPut(key: unknown, value: unknown, options: unknown, name?: string) {
    return this.namedCell("kv", name).kvPut(String(key), String(value), options as never);
  }
  kvList(options: { prefix?: string; limit?: number; cursor?: string }, name?: string) {
    return this.namedCell("kv", name).kvList(options ?? {});
  }
  sqlBatch(statements: { statement: string; parameters: unknown[] }[], name?: string) {
    if (!Array.isArray(statements) || statements.length > 100) throw new TypeError("A batch holds up to 100 statements.");
    return this.namedCell("sqlite", name).sqlBatch(statements);
  }
  kvDelete(key: unknown, name?: string) { return this.namedCell("kv", name).remove(String(key)); }
  sqlQuery(statement: string, parameters: unknown[], name?: string) {
    return this.namedCell("sqlite", name).sql(statement, parameters);
  }

  objectKey(key: unknown) { return `${this.ctx.props.app}/${String(key)}`; }
  #describe(object: { key: string; size: number; etag: string; uploaded?: Date } & ObjectMetadata) {
    const { key, size, etag, uploaded, httpMetadata, customMetadata } = object;
    return { key: key.slice(this.ctx.props.app.length + 1), size, etag, uploaded: uploaded?.getTime(), httpMetadata, customMetadata };
  }
  async objectRead(key: unknown) {
    const object = await this.env.APP_OBJECTS.get(this.objectKey(key));
    return object ? { ...this.#describe(object), bytes: await object.arrayBuffer() } : null;
  }
  async objectHead(key: unknown) {
    const object = await this.env.APP_OBJECTS.head(this.objectKey(key));
    return object ? this.#describe(object) : null;
  }
  async objectWrite(key: unknown, value: unknown, options?: ObjectMetadata) {
    const object = await this.env.APP_OBJECTS.put(this.objectKey(key), value, options);
    return { size: object.size, etag: object.etag };
  }
  objectDelete(keys: unknown) {
    const list = (Array.isArray(keys) ? keys : [keys]).map((key) => this.objectKey(key));
    return this.env.APP_OBJECTS.delete(list.length === 1 ? list[0] as string : list);
  }
  async objectList({ prefix = "", cursor, limit = 1000, delimiter }: { prefix?: string; cursor?: string; limit?: number; delimiter?: string } = {}) {
    const scope = `${this.ctx.props.app}/`;
    const page = await this.env.APP_OBJECTS.list({
      prefix: scope + prefix, cursor, delimiter, limit: Math.min(Math.max(Math.trunc(limit) || 1000, 1), 1000),
      include: ["httpMetadata", "customMetadata"],
    });
    return {
      objects: page.objects.map((object) => this.#describe(object)),
      delimitedPrefixes: (page.delimitedPrefixes ?? []).map((value) => value.slice(scope.length)),
      truncated: page.truncated, cursor: page.cursor,
    };
  }

  async assetRead(path: string, method: string) {
    const { app, version } = this.ctx.props;
    return readAsset((await readBundle(this.env, app, version))?.files, path, method);
  }

  async durableFetch(className: unknown, name: unknown, request: WireRequest) {
    validFacet(className, name);
    const { app, version } = this.ctx.props;
    const bundle = await readBundle(this.env, app, version);
    if (!bundle) throw new Error("App revision unavailable.");
    return this.env.APP_STORAGE.getByName(app).facet(className as string, name as string, bundle, request);
  }

  /**
   * Streaming path for Durable Object and service calls: the request and
   * response pass through untouched, so bodies stream and WebSocket upgrades
   * work. `x-fleet-durable: ["Class","name"]` or `x-fleet-service: alias` picks the target.
   */
  override async fetch(request: Request): Promise<Response> {
    const durable = request.headers.get("x-fleet-durable");
    const service = request.headers.get("x-fleet-service");
    const headers = new Headers(request.headers);
    for (const name of [...headers.keys()]) if (name.startsWith("x-fleet-")) headers.delete(name);
    const { app, version, services, chain } = this.ctx.props;
    if (durable !== null) {
      let target: unknown;
      try { target = JSON.parse(durable); } catch { target = null; }
      const [className, name] = Array.isArray(target) ? target : [];
      validFacet(className, name);
      headers.set("x-fleet-facet", JSON.stringify([className, name]));
      headers.set("x-fleet-version", version);
      return this.env.APP_STORAGE.getByName(app).fetch(new Request(request.url, { method: request.method, headers, body: request.body }));
    }
    if (service !== null) {
      const target = Object.hasOwn(services, service) ? services[service] : null;
      if (!target || chain.includes(target) || chain.length >= 4) throw new Error("Invalid service binding, cycle or depth limit.");
      const bundle = await readBundle(this.env, target);
      if (!bundle) throw new Error("Target app has no active deployment.");
      headers.delete("authorization");
      headers.delete("cookie");
      const { pathname, search } = new URL(request.url);
      return dispatchApp(this.env, this.ctx, target, bundle, [...chain, target]).fetch(
        new Request(`https://${target}.internal${pathname}${search}`, { method: request.method, headers, body: request.body }));
    }
    return new Response("Unknown broker request.", { status: 400 });
  }

  async serviceFetch(alias: string, input: WireRequest) {
    const { services, chain } = this.ctx.props;
    const target = Object.hasOwn(services, alias) ? services[alias] : null;
    if (!target || chain.includes(target) || chain.length >= 4) throw new Error("Invalid service binding, cycle or depth limit.");
    const bundle = await readBundle(this.env, target);
    if (!bundle) throw new Error("Target app has no active deployment.");
    const { pathname, search } = new URL(input.url);
    const headers = new Headers(input.headers);
    headers.delete("authorization");
    headers.delete("cookie");
    const request = new Request(`https://${target}.internal${pathname}${search}`, {
      method: input.method, headers, body: input.body,
    });
    return encodeResponse(await dispatchApp(this.env, this.ctx, target, bundle, [...chain, target]).fetch(request));
  }

  async queueSend(body: unknown, options?: { delaySeconds?: number }) {
    const { app } = this.ctx.props;
    await this.env.FLEET_QUEUE.send({ app, body },
      options?.delaySeconds === undefined ? undefined : { delaySeconds: options.delaySeconds });
    await record(this.env, app, { "queue:sent": 1, "queue:default:sent": 1 }, { "queue:lastSentAt": Date.now(), "queue:default:lastSentAt": Date.now() });
  }

  async queueSendBatch(messages: { body: unknown; delaySeconds?: number }[]) {
    const { app } = this.ctx.props;
    await this.env.FLEET_QUEUE.sendBatch(messages.map(({ body, delaySeconds }) => ({ body: { app, body }, delaySeconds })));
    await record(this.env, app, { "queue:sent": messages.length, "queue:default:sent": messages.length },
      { "queue:lastSentAt": Date.now(), "queue:default:lastSentAt": Date.now() });
  }

  async #bundle() {
    const { app, version } = this.ctx.props;
    const bundle = await readBundle(this.env, app, version);
    if (!bundle) throw new Error("App revision unavailable.");
    return bundle;
  }

  async workflowStart(binding: string, options: { id?: unknown; params?: unknown }) {
    return startWorkflow(this.env, this.ctx.props.app, await this.#bundle(), binding, options ?? {});
  }

  async workflowAction(binding: string, id: unknown, action: string, argument?: unknown) {
    return workflowAction(this.env, this.ctx.props.app, await this.#bundle(), binding, id, action, argument);
  }

  queuePublish(queue: string, messages: OutgoingMessage[]) {
    return publish(this.env, this.ctx.props.app, this.ctx.props.queues, queue, messages);
  }

  /** Runs Dynamic Worker code in its own isolate: no bindings, no network, the app's CPU limits. */
  async loaderFetch(key: unknown, code: LoadedCode, entrypoint: string | null, input: WireRequest) {
    const { app, version } = this.ctx.props;
    if (typeof key !== "string" || !/^(?:id|anon):[\w.:-]{1,64}$/.test(key)) throw new TypeError("Invalid Worker Loader ID.");
    if (!code || typeof code.mainModule !== "string" || !code.modules || typeof code.modules !== "object"
      || !Object.hasOwn(code.modules, code.mainModule) || Object.keys(code.modules).length > 64
      || JSON.stringify(code.modules).length > 8 * 1024 * 1024) {
      throw new TypeError("Worker code needs a mainModule that is one of up to 64 modules (8 MiB in all).");
    }
    if (entrypoint !== null && (typeof entrypoint !== "string" || !/^[A-Za-z_$][\w$]*$/.test(entrypoint))) {
      throw new TypeError("Invalid entrypoint name.");
    }
    const env = JSON.parse(JSON.stringify(code.env ?? {}));
    const worker = this.env.APP_LOADER.get(`${app}:${version}:dyn:${key}`, () => ({
      compatibilityDate: typeof code.compatibilityDate === "string" ? code.compatibilityDate : "2026-01-01",
      compatibilityFlags: Array.isArray(code.compatibilityFlags) ? code.compatibilityFlags.filter((flag) => typeof flag === "string") : [],
      mainModule: code.mainModule, modules: code.modules, env, globalOutbound: null, limits: { cpuMs: 100, subRequests: 32 },
    }));
    await record(this.env, app, { "loader:requests": 1 }, { "loader:lastAt": Date.now() });
    const { url, ...init } = input;
    return encodeResponse(await worker.getEntrypoint(entrypoint ?? undefined).fetch(new Request(url, init as RequestInit)));
  }

  workflowKey(id: unknown) {
    return workflowKey(this.ctx.props.app, id);
  }

  async workflowCreate({ id = crypto.randomUUID(), steps, params }: { id?: string; steps: WorkflowStepSpec[]; params: unknown }) {
    if (!Array.isArray(steps) || !steps.length || steps.length > 32 || steps.some((step) => {
      if (typeof step === "string") return !/^[\w-]{1,40}$/.test(step);
      return !step || typeof step !== "object"
        || !Number.isSafeInteger(step.sleep) || step.sleep < 1 || step.sleep > 86_400_000;
    })) throw new TypeError("Use one to 32 named steps or bounded sleeps.");
    const { app, version } = this.ctx.props;
    await this.env.FLEET_WORKFLOW.create({ id: this.workflowKey(id), params: { app, version, steps, params } });
    try {
      await this.cell("meta").append("workflows", { id, createdAt: Date.now(), steps }, 50);
    } catch (error) {
      console.error(`App ${app} workflow record failed`, error);
    }
    return id;
  }

  async workflowStatus(id: string) {
    return (await this.env.FLEET_WORKFLOW.get(this.workflowKey(id))).status();
  }
}
