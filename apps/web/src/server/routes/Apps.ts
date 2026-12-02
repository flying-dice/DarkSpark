import ApplicationFactory from "../ApplicationFactory.ts";
import { AppsData, CreateAppData, ProjectsData } from "../schemas/index.ts";
import { operation, readJson } from "./http.ts";

/** `GET /api/apps` — every provisioned app. */
export const ListApps = ApplicationFactory.createHandlers(
  operation("listApps", "List all apps", AppsData),
  (c) => c.json({ apps: c.var.app.apps.list() }),
);

/** `POST /api/apps` — provision an app. Idempotent on the name. */
export const CreateApp = ApplicationFactory.createHandlers(
  operation("createApp", "Provision an app", CreateAppData, { status: 201, request: CreateAppData }),
  async (c) => c.json(c.var.app.apps.provision((await readJson(c)).name), 201),
);

/** `GET /api/projects` — every app with what it deploys and declares, for the console's landing page. */
export const ListProjects = ApplicationFactory.createHandlers(
  operation("listProjects", "List projects with capability summaries", ProjectsData),
  (c) => c.json({ projects: c.var.app.apps.summaries() }),
);
