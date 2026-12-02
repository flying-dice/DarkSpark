# DarkSpark

DarkSpark runs independently deployed Worker apps on three shared celld nodes. The API manages apps, drafts, named resources, revisions, and rollback. The same operations are available to agents through MCP. Each Worker loads on demand into a V8 isolate on the peer serving the request. Idle apps use no dedicated container.

## Start

### Native development

On Apple Silicon, install `celld` v0.6.3 and MinIO. The launcher also needs Bun on `PATH`.

```sh
curl -fsSL https://celld.dev/install.sh | env CELLD_VERSION=v0.6.3 sh
export PATH="$HOME/.local/bin:$PATH"
brew install minio
bun install --frozen-lockfile
bun run dev
```

The launcher starts MinIO, the control service, and one celld peer. The API and Worker ingress use ports 3000 and 8787 on loopback. Ctrl+C stops the processes. The local bucket, control database, and peer state persist under `.celld-local/`. Use the three-peer Compose stack for `bun run test`.

### Docker Compose

Use Docker with Compose v2. Install Bun locally to run the verification script.

```sh
docker compose up -d --build --wait
```

For local development with one celld peer, start the bucket, control service, and `node-a`.

```sh
docker compose up -d --build --wait bucket control node-a
```

If the full stack is already running, stop `node-b` and `node-c` with `docker compose stop node-b node-c`. Use the full stack for the verification suite.

The control API listens on `http://127.0.0.1:3000`. The Worker ingress listens on `http://127.0.0.1:8787`. Both ports bind to loopback by default. The MinIO bucket and each peer's operator port are private to the Compose network.

### One service

`apps/web` is the whole control plane: a single Bun process serving the GUI and the Hono API (with Scalar docs at `/api` and an OpenAPI document at `/v3/api-docs`) on port 3000, MCP at `/mcp`, and the Worker ingress on port 8787. Server code is in `apps/web/src/server` (routes, zod schemas, services) and the React and shadcn GUI is in `apps/web/src/client`. The router Worker deployed to celld lives in its own package, `apps/runtime`. `bun run schema` regenerates `openapi.json` and the typed client in `src/client/api.ts`. `bun run typecheck` checks the workspace.

The control API and MCP accept unauthenticated requests. Anyone who can reach the control port can manage every app. `CONTROL_PORT`, `CONTROL_BIND`, `WORKER_PORT`, and `WORKER_BIND` adjust the published ports and interfaces. Override the example local bucket credentials with `CELLD_S3_USER` and `CELLD_S3_PASSWORD`.

The Compose memory ceiling defaults to 3 GiB per peer. `CELLD_NODE_MEMORY` sets the container limit and `CELLD_MAX_RSS_MB` sets celld's pressure threshold. These limits do not reserve memory. Local Compose disables celld's first-readiness rollout gate by default because rootless Docker can report a shared cgroup working set. Health checks still go through celld. Set `CELLD_READY_FLEET_GATE_MS=120000` on a deployment with per-peer cgroups and coordinated rolling restarts.

## Examples

[`examples/`](examples) has small TypeScript apps, one per API: KV, SQLite, objects, Durable Objects, assets, service bindings, queues, cron, and workflows, plus a full Framework7 iPad notes app. `bun run deploy kv-counter` builds one into a single file and publishes it.

## Cloudflare compatibility

What an app sees through `@darkspark/runtime/sdk`, against the services celld implements. Every row has GUI and MCP control unless noted.

| Service | In DarkSpark | Console page / MCP tools |
| --- | --- | --- |
| Workers `fetch`, `queue`, `scheduled` | Supported; responses stream | Source, Deployments / `write_file`, `deploy_app`, `invoke_app` |
| Variables and secrets | `vars` in the project; write-only secrets that roll the active revision | Environment / `set_var`, `set_secret`, `list_secrets` |
| KV | `get` (text, json, arrayBuffer, bulk), `getWithMetadata`, `put` with TTL and metadata, `delete`, `list` | Key-value / `inspect_resource`, `inspect_default_storage` |
| D1 | `prepare`, `exec`, atomic `batch` | SQL tables / same tools |
| R2 | `get`, `head`, `put` with metadata, `delete` (one or many), `list` with prefix and delimiter | Objects / `list_objects` |
| Durable Objects and facets | `env.OBJECTS.get(class, name)` and namespace bindings (`idFromName`, `newUniqueId`, `getByName`); `fetch` and WebSockets (hibernation API) | Durable Objects, Bindings / `bind_durable_object`, `list_durable_objects` |
| Queues | Named queues per app, `send`/`sendBatch` with delays, consumers with `maxRetries` and a dead-letter queue, dead-letter list with redrive | Queues / `bind_queue_producer`, `set_queue_consumer`, `send_queue_message`, `list_dead_letters`, `redrive_dead_letters` |
| Workflows | `WorkflowEntrypoint` with `step.do` (retry config), `step.sleep`, `step.sleepUntil`, `step.waitForEvent`; instances with `status`, `pause`, `resume`, `terminate`, `restart`, `sendEvent` | Workflows / `bind_workflow`, `start_workflow`, `workflow_action`, `send_workflow_event` |
| Dynamic Workers | `env.LOADER.get(id, getCode)` and `load(code)`; loaded code gets plain JSON `env`, no bindings and no network | Bindings / `bind_worker_loader` |
| Cron Triggers, static assets, service bindings, WASM | Supported | Bindings, Overview / `set_crons`, `bind_service` |
| Python Workers | Not available: celld's Worker Loader compiles `.py` modules as JavaScript, and every DarkSpark app runs as a Dynamic Worker | — |
| Containers (experimental in celld) | Not enabled: needs a Docker engine inside every celld node and container classes in the router deployment | — |
| Workers AI, Vectorize, Hyperdrive, Browser Rendering, Email | Not implemented by celld | — |

Workflow code follows Cloudflare's replay rules: everything outside `step.do` runs again on every replay, and `run()` must not catch the internal signal a step throws to pause the instance. `bun run test:platform` exercises every supported row end to end.

## Deploy an app

```sh
export CELLD_API=http://127.0.0.1:3000

curl -fsS "$CELLD_API/api/apps" \
  -H 'Content-Type: application/json' \
  --data '{"name":"hello"}'

curl -fsS "$CELLD_API/api/apps/hello/deployments" \
  -H 'Content-Type: application/json' \
  --data '{"label":"Hello v1","source":"export default { fetch() { return new Response(\"hello\"); } };"}'

curl -fsS http://127.0.0.1:8787/apps/hello/
curl -fsS --resolve hello.localhost:8787:127.0.0.1 http://hello.localhost:8787/
```

The deployment accepts either a single bundled JavaScript `source` or `entry` and a `files` object. For example, `{"entry":"src/worker.mjs","files":{"src/worker.mjs":"…","src/lib.mjs":"…","public/index.html":"…"}}`. Relative imports work across modules. Add static text files under `public/`. Bundle third-party dependencies before upload, for example with esbuild and ESM output. Optional `wasm` maps relative `.wasm` paths to base64 binaries. The request limit is 4 MiB.

Use the app hostname for a separate browser origin and absolute asset URLs. In an internal deployment, set `APP_HOST_SUFFIX` to a domain you control, point wildcard DNS at your internal reverse proxy, and preserve the original Host header. Terminate TLS at the proxy and use a separate hostname for the control API.

## API

The Hono control plane serves the [Scalar API reference](http://127.0.0.1:3000/api) and its [generated OpenAPI document](http://127.0.0.1:3000/v3/api-docs).

| Method and path | Operation |
| --- | --- |
| `GET /api/fleet` | Router version, peer readiness, and resource metrics |
| `GET /api/apps` | List all apps |
| `POST /api/apps` | Provision an app |
| `GET /api/apps/:app/draft` | Read the saved draft |
| `PUT /api/apps/:app/draft` | Save entry, files, bindings, service aliases, and triggers |
| `GET /api/apps/:app/resources` | List named resources |
| `POST /api/apps/:app/resources` | Create `{"name":"orders","kind":"sqlite"}` or `{"name":"flags","kind":"kv"}` |
| `GET /api/apps/:app/resources/:name/inspect` | Read up to 100 KV entries or list SQLite tables. Add `?table=orders` to read rows |
| `GET /api/apps/:app/deployments` | List revisions |
| `POST /api/apps/:app/deployments` | Publish an app revision |
| `GET /api/apps/:app/deployments/:id` | Read a revision and its project |
| `POST /api/apps/:app/deployments/:id/rollback` | Republish a revision under the same app |
| `POST /api/invoke` | Test a Worker with `{"path":"/apps/hello/","node":"node-a"}`. The node is optional |

A deployment updates the app's active bundle. The router and other apps keep running. An in-flight workflow retains its creating revision. Celld routes SQLite operations to one owner for each database. Use an atomic SQL statement for operations such as increments. Celld can move ownership to another peer and recover acknowledged data from the shared bucket.

## MCP

Connect using Streamable HTTP at `http://127.0.0.1:3000/mcp`.

```toml
[mcp_servers.darkspark]
url = "http://127.0.0.1:3000/mcp"
```

The server advertises its tools through `tools/list`. An agent can read drafts, create and modify files, choose the entry module, create and inspect storage, bind resources and services, configure cron, publish, and roll back.

## App bindings

| Binding | Supported operations |
| --- | --- |
| `env.KV` | App-scoped `get`, JSON reads, `put`, and `delete` |
| `env.DB` | App-scoped SQLite with `exec`, `prepare`, `bind`, `run`, `all`, `first`, and `raw` |
| `env.R2` | App-scoped object `get`, `put`, and `delete` |
| `env.OBJECTS` | `get("ExportedClass", "name").fetch(request)` for a named Durable Object facet with its own SQLite database |
| `env.SERVICES` | `get("PRICING").fetch(request)` for a configured app target |
| `env.ASSETS` | `fetch(request)` for text files under `public/` |
| `env.QUEUE` | `send(value, options)` and `sendBatch(messages)` |
| `env.WORKFLOW` | `create({ id, steps, params })` and `get(id).status()` |

Named SQLite and KV resources use the same APIs as `DB` and `KV`. Set `"bindings":{"ORDERS":"orders"}` in a deployment to use `env.ORDERS`. Set `"services":{"PRICING":"pricing"}` to enable direct calls. Service calls strip cookies and authorization, reject cycles, and stop at four apps including the caller.

Export a `queue(batch, env, ctx)` handler on the default Worker to consume messages. A message can be acknowledged or retried. Delivery is at least once. Failed retries go to a shared dead-letter queue.

Set `crons`, for example `["*/5 * * * *"]`, and export `scheduled(event, env, ctx)`. The schedule is UTC and the event contains `cron` and `scheduledTime`.

A workflow calls `workflowStep(name, input, env, ctx)` on its pinned revision. For example, create an instance with `steps: ["double", { sleep: 1000 }, "add"]`. The runtime durably records step results and sleeps. An app can query only its own instances.

## Scope and testing

Three peer containers share one underlying celld deployment. The router uses native Dynamic Workers, SQLite Durable Objects, R2, Queues, Cron Triggers, and Workflows. The control plane adds per-app revisions and bindings for dynamically loaded Workers.

The ingress uses health-aware round robin. An in-flight request can fail during peer loss. Apps run under a 100 ms CPU budget with no general outbound networking. The setup is for trusted internal code. A single MinIO instance and control service are used for local development. Per-isolate hard memory limits, binary static assets, session and batch support for D1, WebSocket forwarding, R2 multipart, and full Cloudflare API parity are outside this release.

```sh
bun run test
bun run test --background
bun run test --failover
```

The test exercises the deployment API, MCP, separate app storage, and SQLite writes from all three peers. Background verification waits for a live cron tick. The failover option kills and restarts one peer in the local test fleet.
