import ApplicationFactory from "../ApplicationFactory.ts";
import { PutSpecData, SpecDocumentData, SpecInfoData, SpecsData } from "../schemas/index.ts";
import { appParameter, operation, param, pathParameter, readJson } from "./http.ts";

const nameParameter = pathParameter("name");

/** `GET /api/apps/:app/specs` — API documents attached to the app. */
export const ListSpecs = ApplicationFactory.createHandlers(
  operation("listSpecs", "List an app's attached API documents", SpecsData, { parameters: [appParameter] }),
  (c) => c.json({ specs: c.var.app.apps.specs(param(c, "app")) }),
);

/**
 * `PUT /api/apps/:app/specs/:name` — attach or replace an OpenAPI 3.x or
 * AsyncAPI 2/3 document. `content` is JSON or YAML text, or an object.
 */
export const PutSpec = ApplicationFactory.createHandlers(
  operation("putSpec", "Attach or replace an API document", SpecInfoData, {
    status: 200, request: PutSpecData, parameters: [appParameter, nameParameter],
    extraResponses: { 201: { description: "Attached" } },
  }),
  async (c) => {
    const { info, created } = c.var.app.apps.setSpec(param(c, "app"), param(c, "name"), await readJson(c));
    return c.json(info, created ? 201 : 200);
  },
);

/** `GET /api/apps/:app/specs/:name` — the document itself, normalised to JSON. */
export const GetSpec = ApplicationFactory.createHandlers(
  operation("getSpec", "Read an attached API document", SpecDocumentData, { parameters: [appParameter, nameParameter] }),
  (c) => c.json(c.var.app.apps.spec(param(c, "app"), param(c, "name")).document),
);

/** `DELETE /api/apps/:app/specs/:name` */
export const DeleteSpec = ApplicationFactory.createHandlers(
  operation("deleteSpec", "Remove an attached API document", SpecInfoData, {
    status: 204, parameters: [appParameter, nameParameter],
  }),
  (c) => {
    c.var.app.apps.removeSpec(param(c, "app"), param(c, "name"));
    return c.body(null, 204);
  },
);
