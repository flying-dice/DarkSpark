---
name: document-app
description: Use when adding a new DarkSpark app (a new package under examples/ or any app deployed with `bun run deploy`), when changing an app's routes, bindings, crons or page, or when bringing an existing app's docs up to standard. Covers the attached API document (what the console's API tab and MCP agents read), the app README in the house manual shape, the examples index, screenshots for apps with a page, and the coverage check, so no app ships undocumented.
---

# Documenting a DarkSpark app

An app is documented when a new user and an MCP agent can each use it without reading its source. That takes three
things, kept in step with the code:

| Part | Done means |
|---|---|
| **API document** | `openapi.json` generated from the Hono app, every operation with an `operationId` and a summary, every field described, listed in `darkspark.specs` so `bun run deploy` attaches it |
| **README** | `examples/<name>/README.md` in the manual shape below and the style of `style.md`, with one row per operation, binding and cron |
| **Index** | A row in the `examples/README.md` table, and a line in the root `README.md` "Examples" section if the app is a headline example |

`bun .claude/skills/document-app/check.ts <name>` checks the shape and the coverage. Failures are blocking; warnings
are style hits to read and fix where they are real.

Before you start, read `style.md` (next to this file), the root `README.md` (its terms are the terms you use), and
`examples/README.md` (the package layout and the `darkspark` field).

## 0. List what the app does first

Write down every route (method and path), every binding (`env.<ALIAS>`, from `darkspark.resources` and
`darkspark.services`), every non-fetch handler (`scheduled`, `queue`, `workflowStep`) with its trigger, and, if the
app has a page in `public/`, every control on that page. This list drives everything else: each item gets an entry
in the API document (routes) **and** a row in the README **and** at least one Common Tasks procedure or
Troubleshooting entry where a user would need it.

## 1. API document

The API document is the reference for agents and for the console. `bun run deploy` uploads each file listed in
`darkspark.specs`, the console shows it in the app's API tab (Scalar, with "try it" through the control service), and
an agent finds it with the MCP tool `list_specs`.

- Build routes with `describeRoute` from `hono-openapi`. Every route has an `operationId` (lowerCamel verb first:
  `listNotes`, `createNote`, `resetCount`), a `summary` written as a short imperative ("Add a note"), and a
  `description` when the summary does not say enough (limits, ordering, side effects, idempotence).
- Every response code the route returns has a `description`. A JSON body has a `resolver(Schema)`.
- Validate input with `validator(...)`, so the parameters and bodies appear in the document.
- Name every reusable schema with `.meta({ ref: "Note" })`. Give every field `.meta({ description, example })`
  (or `.describe()`), including path and query parameters. Units belong in the description: "Unix ms".
- Regenerate with `bun run spec <name>` after any route change, and commit `openapi.json` with the code. Do not edit
  `openapi.json` by hand.
- `package.json` lists it: `"specs": [{ "name": "api", "file": "openapi.json" }]`.
- An app with no Hono `src/app.ts` (a bare `export default { fetch }`) has no generated document. Its README
  routes table is the only reference, so keep it exact. Prefer a Hono `src/app.ts`, as every example has.

## 2. README (the app's manual)

`examples/<name>/README.md`. The title is the app name exactly as `darkspark.app` gives it: `# kv-counter`. Then a
Table of Contents, a `---` rule, and these numbered chapters in this order (`## 1 - What It Is For`):

1. **What It Is For** – What the app does, which DarkSpark API it shows, and who uses it. Two or three sentences.
2. **Deploy It** – The command (`bun run deploy <name>`), what the deploy script creates (each resource, service
   binding and cron, from `darkspark`), the two addresses (`/apps/<name>/` on the Worker ingress, and the app
   hostname), and the apps that must exist first (service targets). Add a section **Through MCP** if an agent would
   deploy it by hand: the MCP tools in order (`create_app`, `write_file`, `create_resource`, `bind_resource`,
   `bind_service`, `set_crons`, `deploy_app`, `set_spec`).
3. **The Page** – Only for an app with `public/index.html` (the check requires it then). A screenshot after the first
   paragraph, a definition list of the parts of the page from top to bottom, then a **Controls** table: one row per
   button, field, link and menu item, by the name on the screen.
4. **Routes Reference** – One table row per operation in the API document, then the bindings, then the handlers:

   ```md
   | Route | Operation | What it does |
   | --- | --- | --- |
   | `GET /hits/{key}` | `getCount` | Returns the count for the key. Returns 0 for a new key. |

   ### Bindings

   | Binding | Kind | What the app keeps there |
   | --- | --- | --- |
   | `env.COUNTER` | KV resource `counter` | One integer count per key. |

   ### Handlers

   | Handler | Trigger | What it does |
   | --- | --- | --- |
   | `scheduled` | `* * * * *` (UTC) | Writes the tick time to `env.KV`. |
   ```

   Write the route as `` `METHOD /path` `` with `{param}` exactly as in `openapi.json`, and the operation as its
   `operationId` in code. Leave out the Handlers section if the app exports only `fetch`.
5. **Common Tasks** – Numbered procedures for the jobs a user does most, each with the `curl` command to copy
   (against `http://127.0.0.1:8787/apps/<name>/`) and the response it gives. Run every command and paste the real
   response.
6. **Troubleshooting** – Problems and fixes as a definition list: the symptom in bold, an en dash, the cause and the
   fix. Include the ones this app can hit: a missing resource or service target, a 400 from the validator, the
   100 ms CPU budget, a cron that has not fired yet, eventual counts from KV.
7. **Need Help?** – Last. Points to the API tab in the console, `examples/README.md`, and the root `README.md`
   chapter that covers the API this app shows (App bindings, MCP, Scope and testing).

Number the chapters in order with no gaps, so an app without a page has six chapters.

## 3. Index

- Add the row to the `examples/README.md` table: `` | [`<name>`](<name>) | <API> | <try it> | ``, in the order the
  table groups APIs.
- If the app is the reference example for an API, add it to the root `README.md` "Examples" paragraph.
- Keep `package.json` `description` to one sentence in the same words as chapter 1. `bun run spec` copies it into
  the API document.

## 4. Screenshots (apps with a page)

- Take them from the real app on a running fleet (`bun run dev`, `bun run deploy <name>`), with Playwright at
  `deviceScaleFactor: 2`, at the size the app is for (iPad landscape for `ipad-notes`). Use sample data that looks
  real. No mock-ups, no arrows or labels drawn on the image.
- Save PNGs in `examples/<name>/images/`, lowercase with hyphens: `ipad-notes-editor.png`. Never in `public/`: the
  deploy script reads `public/` as text and would upload them.
- Open each screenshot and compare it with what the README says. Alt text names the page and its state.

## 5. Check, then open the PR

Run these and fix every failure:

```sh
bun run spec <name>                               # regenerate openapi.json
bun .claude/skills/document-app/check.ts <name>   # README shape, coverage, index row, images
bun run typecheck
bun run deploy <name>                             # on a running fleet: then open the API tab and run each Common Task
```

The check covers structure, not truth. Run each Common Tasks procedure against the deployed app and make sure that
every response in the README is the response you get.

The pull request description includes:

```md
- [ ] API document: operationId, summary and response descriptions on every route; every field described; regenerated with `bun run spec`
- [ ] README: manual chapters in order; one row per operation, binding and handler; style.md checklist done
- [ ] Index: row in examples/README.md (and root README if a headline example)
- [ ] Screenshots (apps with a page): from the real app, opened and compared with the README
- [ ] Ran every Common Tasks procedure against a deployed app; `check.ts` passes
```
