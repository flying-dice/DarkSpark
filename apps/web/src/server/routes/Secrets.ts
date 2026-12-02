import ApplicationFactory from "../ApplicationFactory.ts";
import { PutSecretData, SecretData, SecretsData } from "../schemas/index.ts";
import { appParameter, operation, param, pathParameter, readJson } from "./http.ts";

const nameParameter = pathParameter("name");

/** `GET /api/apps/:app/secrets` — secret names and update times; values are never returned. */
export const ListSecrets = ApplicationFactory.createHandlers(
  operation("listSecrets", "List an app's secret names", SecretsData, { parameters: [appParameter] }),
  (c) => c.json({ secrets: c.var.app.apps.secrets(param(c, "app")) }),
);

/** `PUT /api/apps/:app/secrets/:name` — set a secret; rolls the active revision so it takes effect. */
export const PutSecret = ApplicationFactory.createHandlers(
  operation("putSecret", "Set a secret", SecretData, {
    request: PutSecretData, parameters: [appParameter, nameParameter],
  }),
  async (c) => {
    const { value } = (await readJson(c)) as { value?: unknown };
    return c.json(await c.var.app.apps.setSecret(param(c, "app"), param(c, "name"), value));
  },
);

/** `DELETE /api/apps/:app/secrets/:name` */
export const DeleteSecret = ApplicationFactory.createHandlers(
  operation("deleteSecret", "Delete a secret", SecretData, { status: 204, parameters: [appParameter, nameParameter] }),
  async (c) => {
    await c.var.app.apps.deleteSecret(param(c, "app"), param(c, "name"));
    return c.body(null, 204);
  },
);
