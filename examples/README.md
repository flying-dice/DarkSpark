# Examples

Small apps for DarkSpark, one API each. Every example is a workspace package: TypeScript in `src/index.ts`, built into a single-file Worker and published to the control plane with the shared deploy script.

```sh
bun run dev                 # or: docker compose up -d --build --wait
bun run deploy kv-counter   # builds examples/kv-counter and publishes it
curl http://127.0.0.1:8787/apps/kv-counter/hits
```

`bun run deploy <name> --build` only builds and writes `dist/worker.mjs`. Set `CELLD_API` and `CELLD_WORKER` to deploy to another control plane.

| Example | API | Try it |
| --- | --- | --- |
| [`hello`](hello) | `fetch` | `GET /?name=Ada` |
| [`kv-counter`](kv-counter) | KV (named resource) | `GET /anything` counts hits per path |
| [`sqlite-notes`](sqlite-notes) | SQLite (named resource) | `POST /notes {"text":"hi"}`, `GET /notes` |
| [`ipad-notes`](ipad-notes) | A full Framework7 Notes app (master-detail, panel, router components) on `public/` assets, with a SQLite API and a four-operation agent API | open `/apps/ipad-notes/` at iPad size; `bun run design` compares it with the requirements' prototype |
| [`object-store`](object-store) | Objects (R2-style) | `PUT /files/a.txt`, `GET /files/a.txt` |
| [`durable-room`](durable-room) | Durable Objects | `POST /rooms/lobby {"text":"hi"}` |
| [`platform-tour`](platform-tour) | Variables, secrets, KV list/TTL/metadata, D1 `batch`, R2 `head`/`list` | `GET /env`, `/kv`, `/d1`, `/r2` |
| [`cloudflare-apis`](cloudflare-apis) | Workflows (`step.do`, `sleep`, `waitForEvent`), named queues with a dead-letter queue, Durable Object namespaces, Dynamic Workers | `POST /orders/o1`, `/orders/o1?approve=ada`, `POST /jobs`, `/counter/a`, `/dynamic?name=Ada` |
| [`live-chat`](live-chat) | WebSockets on a Durable Object (hibernation API), streamed responses | open `/apps/live-chat/`, `GET /ticks` |
| [`assets-site`](assets-site) | `public/` assets, `ASSETS` | open `/apps/assets-site/` |
| [`service-gateway`](service-gateway) | Service bindings | deploy `hello`, then `GET /greet?name=Ada` |
| [`queue-jobs`](queue-jobs) | Queues | `POST /jobs {"task":"x"}`, `GET /status` |
| [`cron-ticker`](cron-ticker) | Cron | wait a minute, `GET /` |
| [`workflow-steps`](workflow-steps) | Workflows | `POST /orders {"items":[{"price":10,"qty":2}]}` |

## Layout

```
examples/<name>/
  package.json    "darkspark": { app, resources, services, crons } describes the app
  tsconfig.json   extends ../tsconfig.base.json (Workers libs, no Node or Bun types)
  src/index.ts    the Worker; default export is the handler
  public/         optional static files
```

The `darkspark` field maps to the control API: `resources` (alias → `kv` | `sqlite`) are created and bound under that alias, `services` (alias → app) become service bindings, `crons` are UTC cron expressions, `vars` are plain environment variables, `durableObjects` and `workflows` map aliases to exported classes, `queues` declares producers and consumers, and `loaders` lists Worker Loader bindings. Secrets are write-only: set them with `PUT /api/apps/<app>/secrets/<NAME>` (this rolls the active revision, as on Cloudflare). Binding types and handler shapes come from `@darkspark/runtime/sdk`.
