import { dispatchApp, readAsset, readBundle } from "./bundles.ts";
import { dispatchQueue, dispatchSchedules } from "./events.ts";
import { inspect, type InspectInput } from "./inspect.ts";
import { validFacet } from "./resources.ts";
import type { Ctx, Env } from "./types.ts";

const appPath = /^\/apps\/([a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?)(\/.*)?$/;

/**
 * The router Worker's default export: `/__fleet-storage` inspection for the
 * control service, then `/apps/<app>/…` dispatch into the app's isolate.
 */
export default {
  queue: dispatchQueue,
  scheduled: dispatchSchedules,

  async fetch(request: Request, env: Env, ctx: Ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/__fleet-storage") {
      if (request.method !== "POST") {
        return new Response(null, { status: 404 });
      }
      try {
        return Response.json(await inspect(env, (await request.json()) as InspectInput));
      } catch (error) {
        return Response.json({ error: (error as Error).message }, { status: 400 });
      }
    }

    const match = appPath.exec(url.pathname);
    if (!match) return Response.json({ error: "Use /apps/<app>/ or the app hostname." }, { status: 404 });
    const [, app = "", path = "/"] = match;
    const bundle = await readBundle(env, app);
    if (!bundle) return Response.json({ error: "App has no active deployment." }, { status: 404 });

    const asset = readAsset(bundle.files, path, request.method);
    if (asset) {
      return new Response(asset.body, {
        headers: { "content-type": asset.contentType, "x-content-type-options": "nosniff" },
      });
    }
    const headers = new Headers(request.headers);
    for (const name of [...headers.keys()]) if (name.startsWith("x-fleet-")) headers.delete(name);
    if (!url.hostname.startsWith(`${app}.`)) {
      headers.delete("authorization");
      headers.delete("cookie");
    }
    url.pathname = path;
    const upgrade = request.headers.get("upgrade")?.toLowerCase() === "websocket";
    try {
      const response = await dispatchApp(env, ctx, app, bundle).fetch(new Request(url.href, {
        method: request.method, headers, body: upgrade ? null : request.body,
      }));
      const target = upgrade ? response.headers.get("x-fleet-upgrade") : null;
      if (target === null) return response;
      // The app routed a WebSocket upgrade to one of its Durable Objects (see app-entry `routed`).
      const [className, name] = JSON.parse(target) as [unknown, unknown];
      validFacet(className, name);
      headers.set("x-fleet-facet", JSON.stringify([className, name]));
      headers.set("x-fleet-version", bundle.version);
      return await env.APP_STORAGE.getByName(app).fetch(new Request(url.href, { method: request.method, headers }));
    } catch (error) {
      console.error(`App ${app} request failed`, error);
      return Response.json({ error: "Worker execution failed." }, { status: 502 });
    }
  },
};
