import ApplicationFactory from "../ApplicationFactory.ts";
import { ProjectData } from "../schemas/index.ts";
import { appParameter, operation, param, readJson } from "./http.ts";

/** `GET /api/apps/:app/draft` — the saved working draft (or the starter template). */
export const GetDraft = ApplicationFactory.createHandlers(
  operation("getDraft", "Read an app draft", ProjectData, { parameters: [appParameter] }),
  (c) => c.json(c.var.app.apps.draft(param(c, "app"))),
);

/** `PUT /api/apps/:app/draft` — validate and save the draft. */
export const SaveDraft = ApplicationFactory.createHandlers(
  operation("saveDraft", "Save an app draft", ProjectData, { request: ProjectData, parameters: [appParameter] }),
  async (c) => c.json(c.var.app.apps.saveDraft(param(c, "app"), await readJson(c))),
);
