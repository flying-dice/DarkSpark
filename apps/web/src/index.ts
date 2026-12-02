import { serve } from "bun";
import index from "./client/index.html";
import { app } from "./server/app.ts";
import { application } from "./server/ApplicationFactory.ts";
import { config } from "./server/config.ts";
import { ingress } from "./server/ingress.ts";

// Control API, MCP and the GUI share one port.
const server = serve({
  hostname: config.host,
  port: config.port,
  idleTimeout: 0,
  routes: {
    "/healthz": app.fetch,
    "/mcp": app.fetch,
    "/v3/api-docs": app.fetch,
    "/api": app.fetch,
    "/api/*": app.fetch,

    // Serve index.html for everything else.
    "/*": index,
  },
  development: config.dev && { hmr: true, console: true },
});

// Worker ingress: public traffic routed to deployed apps on healthy peers.
// WebSocket upgrades are bridged to a WebSocket opened against the chosen peer.
interface Bridge { url: string; headers: Record<string, string>; protocols: string[]; upstream?: WebSocket; pending: (string | Buffer)[] }
const worker = serve<Bridge>({
  hostname: config.host, port: config.workerPort, idleTimeout: 0,
  async fetch(request, server) {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return ingress.fetch(request);
    try {
      const { url } = await application.fleet.ingressTarget(request);
      const protocols = (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
      const data: Bridge = { url: url.replace(/^http/, "ws"), headers: application.fleet.webSocketHeaders(request), protocols, pending: [] };
      if (server.upgrade(request, { data, headers: protocols[0] ? { "sec-websocket-protocol": protocols[0] } : undefined })) return undefined;
      return new Response("WebSocket upgrade failed.", { status: 400 });
    } catch (error) {
      return new Response((error as Error).message, { status: 502 });
    }
  },
  websocket: {
    open(client) {
      const upstream = new WebSocket(client.data.url, { headers: client.data.headers, protocols: client.data.protocols } as never);
      upstream.binaryType = "nodebuffer" as BinaryType;
      client.data.upstream = upstream;
      upstream.onopen = () => {
        for (const message of client.data.pending.splice(0)) upstream.send(message as string | Uint8Array<ArrayBuffer>);
      };
      upstream.onmessage = (event) => client.send(event.data as string | Buffer);
      upstream.onclose = (event) => client.close(event.code === 1005 || event.code === 1006 ? 1011 : event.code, event.reason);
      upstream.onerror = () => client.close(1011, "Upstream WebSocket failed.");
    },
    message(client, message) {
      const upstream = client.data.upstream;
      if (upstream?.readyState === WebSocket.OPEN) upstream.send(message as string | Uint8Array<ArrayBuffer>);
      else client.data.pending.push(message);
    },
    close(client, code, reason) {
      const upstream = client.data.upstream;
      if (upstream && upstream.readyState <= WebSocket.OPEN) upstream.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    },
  },
});

console.log(`DarkSpark control + GUI at ${server.url}, worker ingress at ${worker.url}`);

try {
  await application.start();
  console.log("DarkSpark API and Worker ingress ready.");
} catch (error) {
  const failure = error as { stderr?: string; message: string };
  console.error("Fleet startup failed:", failure.stderr?.trim() ?? failure.message);
  process.exit(1);
}

const shutdown = () => {
  void server.stop();
  void worker.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
