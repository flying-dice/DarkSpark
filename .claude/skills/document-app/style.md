# DarkSpark Documentation Style

This guide tells you how to write user documentation for DarkSpark apps: the app README, the `examples/README.md`
rows, and the summaries and descriptions in an API document. The sentences follow the plain English rules of
[SimpleEnglish](https://github.com/AminBlg/SimpleEnglish), which come from ASD-STE100 Simplified Technical English.

## 1 - The Reader

The reader is a developer who is new to DarkSpark. This reader knows HTTP, `curl` and TypeScript. This reader does
not know celld, the control service, or how the router Worker loads an app.

Write each page so that this reader can do the task on the first read. Write to "you". Write about the platform as
"DarkSpark" and about the app by its name, in code: `kv-counter`.

The tone is that of an exact operator runbook. It is patient and plain. It does not joke and it does not sell. It
tells you what to run and what you get back.

## 2 - Sentences and Words

These rules apply to all prose, including table cells and API document summaries.

1. Classify each passage. A procedure tells the reader what to do. A description explains.
2. In a procedure, use the imperative mood. Write one instruction per sentence and 20 words at most.
3. In a description, use simple tenses. Write 25 words at most per sentence. Write one topic per paragraph and six
   sentences per paragraph at most.
4. Write the condition before the command, with a comma: "If the deploy returns 409, delete the resource first."
5. Use active voice and name the actor: "The app writes the note to `env.NOTES`." Do not write "The note is written."
6. Do not use the present perfect. Write "The deploy script created the resource", not "has created".
7. Use only these modal verbs: can, will, must. Do not use should, would, may, might, or could.
8. Do not use contractions. Keep the articles ("the", "a") and keep "that".
9. Do not use semicolons or em-dashes. Write two sentences.
10. Use one word for one meaning in the whole document. Use the table below.
11. Define a term at its first use, in fewer than ten words. Do not define product names such as Bun, Hono or SQLite.
12. State the fact, not its importance. Do not write simply, easily, seamlessly, robust, powerful, crucial, or
    "in order to".
13. Use American spelling: "color", "normalize", "behavior".

### Words to Use

| Use | Do not use |
|---|---|
| app | Worker app, service, project, application (one named Worker that DarkSpark deploys) |
| Worker | script, function, lambda (the code of an app) |
| deploy (verb), revision (noun) | release, version, push, ship (one published state of an app) |
| roll back | revert, undo (republish an earlier revision) |
| resource | database, store, table, bucket (named KV or SQLite storage that an app owns) |
| binding | env var, variable, handle (the name under `env` that gives the app a resource or service) |
| service binding | dependency, link (an `env.SERVICES` alias for another app) |
| peer | node, server, container, instance (one celld process; `node-a` only as its name) |
| control service | control plane, backend, API server (the process on port 3000) |
| Worker ingress | gateway, proxy, router port (the port 8787 that serves apps) |
| console | GUI, dashboard, UI, web app (the pages on port 3000) |
| API document | spec, swagger, schema file (an OpenAPI or AsyncAPI file attached to an app) |
| route | endpoint, URL, handler (a method and path that the app answers) |
| agent | bot, AI, assistant, model (an MCP client) |
| tool | function, command, capability (one MCP operation) |
| folder | directory |
| make sure that | check, verify, confirm, validate, ensure |
| configuration | config, settings |
| run | execute, invoke (a command) |
| type | enter, input (text) |
| click | press, hit, tap (for the mouse, on a page) |
| press | hit, push (for a key) |

## 3 - Procedures

A procedure is a numbered list of steps. Use a procedure for every task that has more than one step.

Put a `###` heading or a lead-in sentence before the list. The lead-in sentence starts with "To" and ends with a colon:
"To count a hit, follow the steps below:"

Follow these rules for each step:

1. Write one action per step.
2. Start with the verb, or with the condition and then the verb.
3. Put a command that the reader runs in a code block after the step, with the language name: `sh`.
4. If a step gives output, show the real output in the next code block, with the language name: `json`.
5. Put the name of each control on a page in bold, exactly as it appears on the screen.
6. If a step has choices, write them as lettered sub-steps (a, b, c).

Example:

> To count a hit, follow the steps below:
>
> 1. Deploy the app.
>
>    ```sh
>    bun run deploy kv-counter
>    ```
>
> 2. Send a hit for the key `home`. The app returns the new count.
>
>    ```sh
>    curl -fsS -X POST http://127.0.0.1:8787/apps/kv-counter/hits/home
>    ```
>
>    ```json
>    {"key":"home","count":1}
>    ```

Write a short task with a single step as one sentence, not a list: "To reset the counter, send `DELETE /hits/home`."

## 4 - Describing a Page, a Package or a Problem

To describe three or more parts, use a definition list. Write it as a bulleted list. Each item is the name in bold, a
space, an en dash ( – ), a space, and the description.

> - **Notes list** – Shows the 50 newest notes, the newest first.
> - **Editor** – Shows the text of the selected note. Saves as you type.
> - **New Note** – Adds an empty note at the top of the list.

1. Write the name exactly as it appears on the screen, or as the file name in code for a package part.
2. Start the description with a verb in the present tense: Shows, Lists, Lets you, Stores, Returns.
3. Keep each description to one or two sentences.
4. Order the items as they appear, from top to bottom and from left to right.

In Troubleshooting, the name is the symptom the reader sees, for example **`curl` returns 404**, and the description
gives the cause, then the fix.

## 5 - Tips, Notes, and Cautions

Use a callout for information that is not a step. Start the paragraph with the label in bold and a colon. Use only
these three labels:

- **Tip** – A faster way or a useful extra. The reader can skip it.
- **Note** – A fact that the reader must know to understand the next step.
- **Caution** – A risk of data loss or of an action that cannot be undone.

Write a caution with the command or condition first, then the risk:

> **Caution:** Do not delete the `notes` resource if you want to keep the notes. DarkSpark removes its data from the
> shared bucket.

Use one callout per section at most. Do not put a callout inside a numbered list.

## 6 - Screenshots

1. Take the screenshot of the real app on a running fleet. Do not use a mock-up.
2. Show the whole page at the size the app is for. A dialog box or a menu can have a tight crop.
3. Use sample data that looks real: a note named "Fix login redirect", not "test 1".
4. Save the image as PNG in `examples/<name>/images/`. Use a lowercase name with hyphens.
5. Put the image after the first paragraph of the chapter.
6. Write alt text that names the page and its state: "The ipad-notes page with one note open".
7. Do not add arrows, circles, or text to an image. Describe the location in the text.

## 7 - API Document Text

The summaries and descriptions in `describeRoute` and `.meta()` follow the same rules, shorter.

| Item | Rule | Example |
|---|---|---|
| `summary` | Imperative, 3 to 8 words, no period | Add a note |
| `description` (route) | Description rules, the facts the summary leaves out | Returns the 50 newest notes, the newest first. |
| Response `description` | A noun phrase for the result | Created note |
| Field `description` | A noun phrase, with the unit | Creation time, in Unix ms |
| `example` | A real-looking value | `"home"` |

## 8 - Formatting Reference

| Item | How to write it | Example |
|---|---|---|
| Title | `#`, the app name as `darkspark.app` gives it | `# kv-counter` |
| Chapter heading | `##`, number, hyphen, name | `## 4 - Routes Reference` |
| Section heading | `###`, name, no number | `### Bindings` |
| App, resource, binding | Code | `kv-counter`, `notes`, `env.NOTES` |
| Route | Code, method and path | `POST /notes` |
| Operation | Code, the `operationId` | `createNote` |
| File, folder, command | Code | `examples/README.md`, `bun run deploy` |
| Button, field, menu on a page | Bold, as on screen | **New Note** |
| Key | Plain text, with + between keys | Ctrl+S |
| Web address | Bold, as a link | **[127.0.0.1:3000](http://127.0.0.1:3000)** |
| Callout | Bold label and colon | **Tip:** |
| Definition | Bold name, en dash, description | **Editor** – Shows the text of the note. |

Use bold only for the items in this table. Do not use bold for emphasis. Do not use emoji or badges.

## 9 - Checklist Before You Publish

Before you publish a page, do these checks:

1. Run `bun .claude/skills/document-app/check.ts <name>` and fix each failure.
2. Read each warning that the check prints. Fix each one that breaks a rule in this guide.
3. Make sure that each term comes from the table in chapter 2.
4. Make sure that each bold item is a name on the screen, a callout label, or a definition term.
5. Make sure that each screenshot shows the real app and has alt text.
6. Run each procedure against a freshly deployed app. Make sure that each step gives the result that the page shows.
