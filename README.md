# Darkflare

Darkflare runs independently deployed Worker apps on three shared celld nodes. The API manages app tokens, drafts, named resources, revisions, and rollback. The same operations are available to agents through MCP. Each Worker loads on demand into a V8 isolate on the peer serving the request. Idle apps use no dedicated container.

## Start

Use Docker with Compose v2. Node.js 24 is needed on the host only for the verification script.

```sh
docker compose up -d --build --wait
docker compose exec -T control cat /data/token
```

The control API listens on `http://127.0.0.1:3000`. The Worker ingress listens on `http://127.0.0.1:8787`. Both ports bind to loopback by default. The MinIO bucket and each peer's operator port are private to the Compose network.

`CONTROL_TOKEN` sets the fleet token explicitly. Otherwise, the control service generates and persists one in its volume. Override the example local bucket credentials with `CELLD_S3_USER` and `CELLD_S3_PASSWORD`. The `CONTROL_PORT`, `CONTROL_BIND`, `WORKER_PORT`, and `WORKER_BIND` variables adjust the published ports and interfaces.

The Compose memory ceiling defaults to 3 GiB per peer. `CELLD_NODE_MEMORY` sets the container limit and `CELLD_MAX_RSS_MB` sets celld's pressure threshold. These limits do not reserve memory. Local Compose disables celld's first-readiness rollout gate by default because rootless Docker can report a shared cgroup working set. Health checks still go through celld. Set `CELLD_READY_FLEET_GATE_MS=120000` on a deployment with per-peer cgroups and coordinated rolling restarts.

## Deploy an app

```sh
export CELLD_API=http://127.0.0.1:3000
export CELLD_TOKEN="$(docker compose exec -T control cat /data/token)"

curl -fsS "$CELLD_API/api/apps" \
  -H "Authorization: Bearer $CELLD_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"name":"hello"}'
```

Copy the returned token into `CELLD_APP_TOKEN`. A fleet token can provision any app. An app token can manage only its own app. Provisioning an existing app issues an additional token for it.

```sh
curl -fsS "$CELLD_API/api/apps/hello/deployments" \
  -H "Authorization: Bearer $CELLD_APP_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"label":"Hello v1","source":"export default { fetch() { return new Response(\"hello\"); } };"}'

curl -fsS http://127.0.0.1:8787/apps/hello/
curl -fsS --resolve hello.localhost:8787:127.0.0.1 http://hello.localhost:8787/
```

The deployment accepts either a single bundled JavaScript `source` or `entry` and a `files` object. For example, `{"entry":"src/worker.mjs","files":{"src/worker.mjs":"…","src/lib.mjs":"…","public/index.html":"…"}}`. Relative imports work across modules. Add static text files under `public/`. Bundle npm dependencies before upload, for example with esbuild and ESM output. Optional `wasm` maps relative `.wasm` paths to base64 binaries. The request limit is 4 MiB.

Use the app hostname for a separate browser origin and absolute asset URLs. In an internal deployment, set `APP_HOST_SUFFIX` to a domain you control, point wildcard DNS at your internal reverse proxy, and preserve the original Host header. Terminate TLS at the proxy and use a separate hostname for the control API.

## API

Send `Authorization: Bearer <token>` on control requests.

| Method and path | Operation |
| --- | --- |
| `GET /api/fleet` | Router version, peer readiness, and resource metrics |
| `GET /api/apps` | List apps visible to the token |
| `POST /api/apps` | Provision an app and issue its deploy token. Administrator only |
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

Connect using Streamable HTTP at `http://127.0.0.1:3000/mcp` with a Bearer token. Use the fleet token for provisioning and a scoped app token for day-to-day agent work.

```toml
[mcp_servers.darkflare]
url = "http://127.0.0.1:3000/mcp"
bearer_token_env_var = "CELLD_APP_TOKEN"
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

Three peer containers share one underlying celld deployment. The router uses native Dynamic Workers, SQLite Durable Objects, R2, Queues, Cron Triggers, and Workflows. The control plane adds scoped tokens, per-app revisions, and bindings for dynamically loaded Workers.

The ingress uses health-aware round robin. An in-flight request can fail during peer loss. Apps run under a 100 ms CPU budget with no general outbound networking. The setup is for trusted internal code. A single MinIO instance and control service are used for local development. Per-isolate hard memory limits, binary static assets, session and batch support for D1, WebSocket forwarding, R2 multipart, and full Cloudflare API parity are outside this release.

```sh
npm test
npm test -- --background
npm test -- --failover
```

The test exercises the deployment API, MCP, separate app storage, and SQLite writes from all three peers. Background verification waits for a live cron tick. The failover option kills and restarts one peer in the local test fleet.
# celld-test
