import { DurableObject } from "cloudflare:workers";
import type { Bindings, Handler } from "@darkspark/runtime/sdk";

/** One chat room per name. Sockets are hibernatable: the room can leave memory while clients stay connected. */
export class ChatRoom extends DurableObject {
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return Response.json({ connected: this.ctx.getWebSockets().length });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ system: `welcome, ${this.ctx.getWebSockets().length} connected` }));
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    const text = typeof message === "string" ? message : new TextDecoder().decode(message);
    for (const peer of this.ctx.getWebSockets()) peer.send(JSON.stringify({ text }));
    void socket;
  }

  override webSocketClose(socket: WebSocket, code: number, reason: string) {
    socket.close(code, reason);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const room = /^\/rooms\/([\w-]{1,40})$/.exec(url.pathname)?.[1];
    if (room) return env.OBJECTS.get("ChatRoom", room).fetch(request);

    // A streamed response: three server-sent events, one every 200 ms.
    if (url.pathname === "/ticks") {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          for (let i = 1; i <= 3; i++) {
            controller.enqueue(encoder.encode(`data: tick ${i}\n\n`));
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
          controller.close();
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    }
    return env.ASSETS.fetch(request);
  },
} satisfies Handler<Bindings>;
