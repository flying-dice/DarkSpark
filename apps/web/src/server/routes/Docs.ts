import { Scalar } from "@scalar/hono-api-reference";
import ApplicationFactory, { type Env } from "../ApplicationFactory.ts";
import { HttpError } from "../errors.ts";
import { param } from "./http.ts";

/**
 * `GET /api/apps/:app/specs/:name/docs` — the Scalar reference for one attached
 * document, meant for an iframe in the console. Not part of the OpenAPI
 * document. OpenAPI "try it" requests go through {@link ProxyApp} so they stay
 * same-origin.
 */
export const SpecDocs = ApplicationFactory.createHandlers((c, next) => {
  const app = param(c, "app");
  const name = param(c, "name");
  const { kind, title } = c.var.app.apps.spec(app, name);
  return Scalar<Env>({
    url: `/api/apps/${app}/specs/${name}`,
    pageTitle: `${title} · ${app}`,
    hideClientButton: true,
    // The Hono integration flag makes Scalar show a hosting promo; this is an embedded viewer.
    _integration: null,
    ...(kind === "openapi" ? { servers: [{ url: `/api/apps/${app}/proxy`, description: `${app} via the control service` }] } : {}),
  })(c, next);
});

/**
 * `ALL /api/apps/:app/proxy/*` — forwards a request to `/apps/:app/*` on the
 * worker ingress. It exists for Scalar's "try it", since the browser can only
 * reach the control port. Same-origin callers only, and responses are sandboxed
 * so an app's HTML can't run on the console's origin.
 */
export const ProxyApp = ApplicationFactory.createHandlers(async (c) => {
  const origin = c.req.header("origin");
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== c.req.header("host"))) {
    throw new HttpError(403, "Proxy origin is not allowed.");
  }
  const app = param(c, "app");
  c.var.app.apps.entities(app); // 404 for unknown apps
  const url = new URL(c.req.url);
  const rest = url.pathname.slice(`/api/apps/${app}/proxy`.length) || "/";
  const request = new Request(new URL(`/apps/${app}${rest}${url.search}`, url), c.req.raw);
  const response = await c.var.app.fleet.ingress(request);
  const headers = new Headers(response.headers);
  headers.set("content-security-policy", "sandbox");
  headers.set("x-content-type-options", "nosniff");
  return new Response(response.body, { status: response.status, headers });
});
