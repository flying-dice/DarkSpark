# @darkspark/runtime

The router Worker that runs inside celld's V8 isolates, written in TypeScript and bundled into a single `router.mjs`.

| File | Role |
| --- | --- |
| `src/router.ts` | Default export: routes `/apps/<app>/…` and `/__fleet-storage` |
| `src/bundles.ts` | Reads revisions and assets, loads app isolates |
| `src/resources.ts` | `FleetAppResources`: the per-app broker for KV, SQLite, objects, assets, services, Durable Objects, queues, workflows and Dynamic Workers |
| `src/storage.ts` | `FleetAppStorage` Durable Object and Durable Object facets |
| `src/events.ts` | Queue, cron, and workflow dispatch; `FleetAppWorkflow` replays app `WorkflowEntrypoint` classes |
| `src/platform.ts` | Workflow instances, named queues and dead letters, shared by the broker and the control endpoint |
| `src/app-entry.ts` | Wrapper loaded into every app isolate (embedded as a string) |
| `src/cron.ts` | Cron parsing, shared with the control service |
| `build.ts` | `buildRouter()`; run directly to write `dist/router.mjs` |

The control service calls `buildRouter()` at startup, so there's no build step to forget. Keep to Workers APIs here: no Node or Bun APIs inside `src/`.
