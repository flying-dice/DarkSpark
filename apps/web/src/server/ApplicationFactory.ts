import { createFactory } from "hono/factory";
import { Application } from "./Application.ts";

export type Env = { Variables: { app: Application } };

export const application = new Application();

/**
 * Import the factory, call `.createApp()` for a Hono router and
 * `.createHandlers()` for route handlers. `initApp` installs the shared
 * {@link Application} on every request so routes never import it directly.
 */
export default createFactory<Env>({
  initApp: (app) => {
    app.use(async (c, next) => {
      c.set("app", application);
      await next();
    });
  },
});
