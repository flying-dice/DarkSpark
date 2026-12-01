import worker from "./worker.mjs";

function prepared(broker, resource, statement, parameters = []) {
  const query = () => broker.sqlQuery(statement, parameters, resource);
  return {
    bind: (...args) => prepared(broker, resource, statement, args),
    async all() {
      const { rows, rowsRead, rowsWritten } = await query();
      return { success: true, results: rows, meta: { rows_read: rowsRead, rows_written: rowsWritten } };
    },
    async run() { return this.all(); },
    async first(column) {
      const row = (await query()).rows[0];
      return column === undefined ? row ?? null : row?.[column] ?? null;
    },
    async raw(options) {
      const { columns, rows } = await query();
      const result = rows.map((row) => columns.map((column) => row[column]));
      return options?.columnNames ? [columns, ...result] : result;
    },
  };
}

function database(broker, name) {
  return {
    prepare: (statement) => prepared(broker, name, statement),
    async exec(statement) {
      const { rowsWritten } = await broker.sqlQuery(statement, [], name);
      return { count: rowsWritten };
    },
  };
}

function kv(broker, name) {
  return {
    async get(key, type) {
      const value = await broker.kvRead(key, name);
      if (value == null) return null;
      return (typeof type === "object" ? type?.type : type) === "json" ? JSON.parse(value) : value;
    },
    put: (key, value) => broker.kvWrite(key, String(value), name),
    delete: (key) => broker.kvDelete(key, name),
  };
}

async function relay(send, input, init) {
  const request = new Request(input, init);
  const response = await send({
    url: request.url,
    method: request.method,
    headers: [...request.headers],
    body: request.body ? await request.arrayBuffer() : null,
  });
  return new Response(response.body, { status: response.status, headers: response.headers });
}

function bindingsFor(broker, configured) {
  return {
    ...Object.fromEntries(Object.entries(configured ?? {}).map(([alias, { kind, name }]) =>
      [alias, kind === "kv" ? kv(broker, name) : database(broker, name)])),
    KV: kv(broker),
    DB: database(broker),
    R2: {
      async get(key) {
        const result = await broker.objectRead(key);
        if (!result) return null;
        const { bytes, ...metadata } = result;
        return { ...metadata, arrayBuffer: async () => bytes, text: async () => new TextDecoder().decode(bytes),
          json: async () => JSON.parse(new TextDecoder().decode(bytes)) };
      },
      put: (key, value) => broker.objectWrite(key, value),
      delete: (key) => broker.objectDelete(key),
    },
    OBJECTS: {
      get(className, name) {
        return { fetch: (input, init) => relay((request) => broker.durableFetch(className, name, request), input, init) };
      },
    },
    SERVICES: {
      get(alias) {
        return { fetch: (input, init) => relay((request) => broker.serviceFetch(alias, request), input, init) };
      },
    },
    ASSETS: {
      async fetch(input, init) {
        const request = new Request(input, init);
        const value = await broker.assetRead(new URL(request.url).pathname, request.method);
        return value
          ? new Response(value.body, { headers: { "content-type": value.contentType, "x-content-type-options": "nosniff" } })
          : new Response("Asset not found", { status: 404 });
      },
    },
    QUEUE: {
      send: (body, options) => broker.queueSend(body, options),
      sendBatch: (messages) => broker.queueSendBatch(messages),
    },
    WORKFLOW: {
      async create(options) {
        const id = await broker.workflowCreate(options);
        return { id, status: () => broker.workflowStatus(id) };
      },
      get: (id) => ({ id, status: () => broker.workflowStatus(id) }),
    },
  };
}

function handler(env, ctx) {
  const bindings = bindingsFor(env.__fleetResources, env.__fleetBindings);
  return { bindings, instance: typeof worker === "function" ? new worker(ctx, bindings) : worker };
}

export const FleetEvents = {
  async deliverQueue(records, env, ctx) {
    const { instance, bindings } = handler(env, ctx);
    if (typeof instance.queue !== "function") throw new Error("No queue handler exported.");
    const decisions = {};
    const mark = (id, decision) => { if (!Object.hasOwn(decisions, id)) decisions[id] = decision; };
    const messages = records.map((record) => ({
      ...record, timestamp: new Date(record.timestamp),
      ack: () => mark(record.id, { ack: true }),
      retry: (options) => mark(record.id, { retry: true, delaySeconds: options?.delaySeconds }),
    }));
    const batch = {
      queue: "default", messages,
      ackAll: () => messages.forEach((message) => message.ack()),
      retryAll: (options) => messages.forEach((message) => message.retry(options)),
    };
    try {
      await instance.queue(batch, bindings, ctx);
      batch.ackAll();
    } catch (error) {
      console.error("Queue handler failed", error);
      batch.retryAll();
    }
    return decisions;
  },

  deliverScheduled(event, env, ctx) {
    const { instance, bindings } = handler(env, ctx);
    if (typeof instance.scheduled !== "function") throw new Error("No scheduled handler exported.");
    return instance.scheduled(event, bindings, ctx);
  },

  deliverWorkflowStep({ name, value }, env, ctx) {
    const { instance, bindings } = handler(env, ctx);
    if (typeof instance.workflowStep !== "function") throw new Error("No workflowStep handler exported.");
    return instance.workflowStep(name, value, bindings, ctx);
  },
};

export default {
  fetch(request, env, ctx) {
    const { instance, bindings } = handler(env, ctx);
    return instance.fetch(request, bindings, ctx);
  },
};
