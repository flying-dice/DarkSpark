import ApplicationFactory from "./ApplicationFactory.ts";
import { HttpError } from "./errors.ts";

/**
 * The public Worker ingress (port 8787): every request is routed to a healthy
 * celld peer. The Host header (`<app>.<APP_HOST_SUFFIX>`) selects the app;
 * otherwise the path is forwarded as is.
 */
export const ingress = ApplicationFactory.createApp();

ingress.use(async (c, next) => {
  await next();
  c.header("x-content-type-options", "nosniff");
});

ingress.onError((error, c) => {
  if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
  console.error(error);
  return c.json({ error: "The control plane could not complete the request." }, 500);
});

ingress.all("*", (c) => c.var.app.fleet.ingress(c.req.raw));
