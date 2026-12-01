import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

export class FleetAppStorage extends DurableObject {
  read(key) { return this.ctx.storage.get(key); }
  async write(key, value) { await this.ctx.storage.put(key, value); }
  async remove(key) { await this.ctx.storage.delete(key); }

  sql(statement, parameters) {
    const cursor = this.ctx.storage.sql.exec(statement, ...parameters);
    const columns = cursor.columnNames;
    const rows = cursor.toArray();
    return { columns, rows, rowsRead: cursor.rowsRead, rowsWritten: cursor.rowsWritten };
  }

  async inspect(kind, table) {
    if (kind === "kv") return { entries: [...await this.ctx.storage.list({ limit: 100 })] };
    const tables = this.ctx.storage.sql.exec(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND lower(name) NOT GLOB 'sqlite_*' " +
      "AND lower(name) NOT GLOB '_cf_*' AND lower(name) NOT GLOB '_litestream_*' ORDER BY name",
    ).toArray().map(({ name }) => name);
    if (table === undefined) return { tables };
    if (!tables.includes(table)) throw new Error("Table not found.");
    return { tables, ...this.sql(`SELECT * FROM "${table.replaceAll('"', '""')}" LIMIT 100`, []) };
  }

  async facet(className, id, bundle, input) {
    const name = JSON.stringify([className, id]);
    const key = `facet:${name}`;
    const previous = await this.ctx.storage.get(key);
    if (previous !== bundle.version) {
      if (previous !== undefined) this.ctx.facets.abort(name, "App revision changed");
      await this.ctx.storage.put(key, bundle.version);
    }
    const facet = this.ctx.facets.get(name, () => ({
      class: loadWorker(this.env, this.ctx.id.name, bundle).getDurableObjectClass(className), id,
    }));
    const { url, ...init } = input;
    return encodeResponse(await facet.fetch(new Request(url, init)));
  }
}

async function readBundle(env, app, version) {
  const artifact = await env.APP_BUNDLES.get(version ? `revisions/${app}/${version}` : `active/${app}`);
  return artifact ? artifact.json() : null;
}

async function encodeResponse(response) {
  return {
    status: response.status,
    headers: [...response.headers],
    body: response.body ? await response.arrayBuffer() : null,
  };
}

export class FleetAppResources extends WorkerEntrypoint {
  cell(name) { return this.env.APP_STORAGE.getByName(`${this.ctx.props.app}:${name}`); }

  namedCell(kind, name) {
    if (!name) return this.cell(kind === "sqlite" ? "sql" : kind);
    if (!Object.values(this.ctx.props.bindings).some((item) => item.name === name && item.kind === kind)) {
      throw new Error("Resource is not bound to this revision.");
    }
    return this.cell(`${kind}:${name}`);
  }

  kvRead(key, name) { return this.namedCell("kv", name).read(String(key)); }
  kvWrite(key, value, name) { return this.namedCell("kv", name).write(String(key), value); }
  kvDelete(key, name) { return this.namedCell("kv", name).remove(String(key)); }
  sqlQuery(statement, parameters, name) { return this.namedCell("sqlite", name).sql(statement, parameters); }

  objectKey(key) { return `${this.ctx.props.app}/${String(key)}`; }
  async objectRead(key) {
    const object = await this.env.APP_OBJECTS.get(this.objectKey(key));
    return object ? { bytes: await object.arrayBuffer(), size: object.size, etag: object.etag } : null;
  }
  async objectWrite(key, value) {
    const object = await this.env.APP_OBJECTS.put(this.objectKey(key), value);
    return { size: object.size, etag: object.etag };
  }
  objectDelete(key) { return this.env.APP_OBJECTS.delete(this.objectKey(key)); }

  async assetRead(path, method) {
    const { app, version } = this.ctx.props;
    return readAsset((await readBundle(this.env, app, version))?.files, path, method);
  }

  async durableFetch(className, name, request) {
    if (typeof className !== "string" || !/^[A-Za-z_$][\w$]*$/.test(className)
      || typeof name !== "string" || !name || new TextEncoder().encode(JSON.stringify([className, name])).length > 200) {
      throw new TypeError("Invalid Durable Object class or name.");
    }
    const { app, version } = this.ctx.props;
    const bundle = await readBundle(this.env, app, version);
    return this.env.APP_STORAGE.getByName(app).facet(className, name, bundle, request);
  }

  async serviceFetch(alias, input) {
    const { services, chain } = this.ctx.props;
    const target = Object.hasOwn(services, alias) ? services[alias] : null;
    if (!target || chain.includes(target) || chain.length >= 4) throw new Error("Invalid service binding, cycle or depth limit.");
    const bundle = await readBundle(this.env, target);
    if (!bundle) throw new Error("Target app has no active deployment.");
    const { pathname, search } = new URL(input.url);
    const headers = new Headers(input.headers);
    headers.delete("authorization");
    headers.delete("cookie");
    const request = new Request(`https://${target}.internal${pathname}${search}`, { method: input.method, headers, body: input.body });
    return encodeResponse(await dispatchApp(this.env, this.ctx, target, bundle, [...chain, target]).fetch(request));
  }

  queueSend(body, options) {
    return this.env.FLEET_QUEUE.send({ app: this.ctx.props.app, body },
      options?.delaySeconds === undefined ? undefined : { delaySeconds: options.delaySeconds });
  }

  queueSendBatch(messages) {
    const { app } = this.ctx.props;
    return this.env.FLEET_QUEUE.sendBatch(messages.map(({ body, delaySeconds }) => ({ body: { app, body }, delaySeconds })));
  }

  workflowKey(id) {
    if (typeof id !== "string" || !/^[\w-]{1,40}$/.test(id)) throw new TypeError("Invalid workflow ID.");
    const { app } = this.ctx.props;
    return `${app.length}-${app}-${id}`;
  }

  async workflowCreate({ id = crypto.randomUUID(), steps, params }) {
    if (!Array.isArray(steps) || !steps.length || steps.length > 32 || steps.some((step) => {
      if (typeof step === "string") return !/^[\w-]{1,40}$/.test(step);
      return !step || typeof step !== "object"
        || !Number.isSafeInteger(step.sleep) || step.sleep < 1 || step.sleep > 86_400_000;
    })) throw new TypeError("Use one to 32 named steps or bounded sleeps.");
    const { app, version } = this.ctx.props;
    await this.env.FLEET_WORKFLOW.create({ id: this.workflowKey(id), params: { app, version, steps, params } });
    return id;
  }

  async workflowStatus(id) {
    return (await this.env.FLEET_WORKFLOW.get(this.workflowKey(id))).status();
  }
}

function dispatchApp(env, ctx, app, bundle, chain = [app], entrypoint) {
  const resources = ctx.exports.FleetAppResources({ props: {
    app, chain, version: bundle.version, services: bundle.services ?? {}, bindings: bundle.bindings ?? {},
  } });
  return loadWorker(env, app, bundle, resources, chain).getEntrypoint(entrypoint);
}

function loadWorker(env, app, bundle, resources, chain) {
  const { version, files, entry, compatibilityDate, wasm, bindings } = bundle;
  return env.APP_LOADER.get(`${app}:${version}:${chain?.join("/") ?? "facet"}`, () => ({
    compatibilityDate,
    mainModule: resources ? "__fleet-entry.mjs" : entry,
    modules: {
      ...Object.fromEntries(Object.entries(files).filter(([name]) => !name.startsWith("public/"))),
      ...(resources ? { "__fleet-entry.mjs": fleetWorkerEntrypoint.replace('"./worker.mjs"', JSON.stringify(`./${entry}`)) } : {}),
      ...Object.fromEntries(Object.entries(wasm).map(([name, bytes]) =>
        [name, { wasm: Uint8Array.from(atob(bytes), (character) => character.charCodeAt(0)) }])),
    },
    ...(resources ? { env: { __fleetResources: resources, __fleetBindings: bindings } } : {}),
    globalOutbound: null,
    limits: { cpuMs: 100, subRequests: 32 },
  }));
}

const assetTypes = {
  html: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript",
  json: "application/json", svg: "image/svg+xml", txt: "text/plain",
};

function readAsset(files, path, method) {
  if (!files || !["GET", "HEAD"].includes(method)) return null;
  const name = `public${path.endsWith("/") ? path + "index.html" : path}`;
  if (!Object.hasOwn(files, name)) return null;
  const type = assetTypes[name.split(".").at(-1)];
  return type ? { body: method === "HEAD" ? null : files[name], contentType: type + "; charset=utf-8" } : null;
}
