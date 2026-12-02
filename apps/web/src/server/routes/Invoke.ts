import ApplicationFactory from "../ApplicationFactory.ts";
import { InvokeRequestData, InvokeResponseData } from "../schemas/index.ts";
import { operation, readJson } from "./http.ts";

/** `POST /api/invoke` — send a test request to a deployed Worker on a chosen or healthy peer. */
export const InvokeWorker = ApplicationFactory.createHandlers(
  operation("invokeWorker", "Invoke a deployed Worker", InvokeResponseData, { request: InvokeRequestData }),
  async (c) => c.json(await c.var.app.fleet.invoke(await readJson(c))),
);
