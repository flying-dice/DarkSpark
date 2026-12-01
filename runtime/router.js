export default {
  queue: dispatchQueue,
  scheduled: dispatchSchedules,

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/__fleet-storage") {
      if (request.method !== "POST" || request.headers.get("x-fleet-inspect") !== env.FLEET_INSPECT_TOKEN) {
        return new Response(null, { status: 404 });
      }
      const { app, kind, name, table } = await request.json();
      try {
        return Response.json(await env.APP_STORAGE.getByName(`${app}:${kind}:${name}`).inspect(kind, table));
      } catch (error) {
        return Response.json({ error: error.message }, { status: 400 });
      }
    }

    const match = /^\/apps\/([a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?)(\/.*)?$/.exec(url.pathname);
    if (!match) return Response.json({ error: "Use /apps/<app>/ or the app hostname." }, { status: 404 });
    const [, app, path = "/"] = match;
    const bundle = await readBundle(env, app);
    if (!bundle) return Response.json({ error: "App has no active deployment." }, { status: 404 });

    const asset = readAsset(bundle.files, path, request.method);
    if (asset) return new Response(asset.body, { headers: { "content-type": asset.contentType, "x-content-type-options": "nosniff" } });
    const headers = new Headers(request.headers);
    if (!url.hostname.startsWith(`${app}.`)) {
      headers.delete("authorization");
      headers.delete("cookie");
    }
    url.pathname = path;
    try {
      return await dispatchApp(env, ctx, app, bundle).fetch(new Request(url, {
        method: request.method, headers, body: request.body,
      }));
    } catch (error) {
      console.error(`App ${app} request failed`, error);
      return Response.json({ error: "Worker execution failed." }, { status: 502 });
    }
  },
};
