import type { Context } from "hono";
import ApplicationFactory from "../ApplicationFactory.ts";
import type { Revision } from "../services/AppService.ts";
import { DeploymentData, DeploymentDetailData, DeploymentsData, PublishData } from "../schemas/index.ts";
import { appParameter, idParameter, operation, param, readJson } from "./http.ts";

const created = (c: Context, revision: Revision) =>
  c.json(revision, 201, { location: `/api/apps/${revision.app}/deployments/${revision.id}` });

/** `GET /api/apps/:app/deployments` — the 50 most recent revisions, newest first. */
export const ListDeployments = ApplicationFactory.createHandlers(
  operation("listDeployments", "List app deployments", DeploymentsData, { parameters: [appParameter] }),
  (c) => c.json({ deployments: c.var.app.apps.history(param(c, "app")) }),
);

/** `GET /api/apps/:app/deployments/:id` — one revision with its bundle. */
export const GetDeployment = ApplicationFactory.createHandlers(
  operation("getDeployment", "Read an app deployment", DeploymentDetailData, { parameters: [appParameter, idParameter] }),
  (c) => c.json(c.var.app.apps.revision(param(c, "app"), param(c, "id"))),
);

/** `POST /api/apps/:app/deployments` — publish a new revision. */
export const PublishApp = ApplicationFactory.createHandlers(
  operation("publishApp", "Publish an app deployment", DeploymentData, {
    status: 201, request: PublishData, parameters: [appParameter],
  }),
  async (c) => {
    c.var.app.requireReady();
    return created(c, await c.var.app.apps.publish(param(c, "app"), await readJson(c)));
  },
);

/** `POST /api/apps/:app/deployments/:id/rollback` — republish an earlier revision. */
export const RollbackApp = ApplicationFactory.createHandlers(
  operation("rollbackApp", "Republish an earlier deployment", DeploymentData, {
    status: 201, parameters: [appParameter, idParameter],
  }),
  async (c) => {
    c.var.app.requireReady();
    return created(c, await c.var.app.apps.rollback(param(c, "app"), param(c, "id")));
  },
);
