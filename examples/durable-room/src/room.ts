import { DurableObject } from "cloudflare:workers";

interface Message { from: string; text: string; at: number }

/** One instance per room name. State lives in the object's own storage. */
export class Room extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const messages = ((await this.ctx.storage.get("messages")) ?? []) as Message[];
    if (request.method === "POST") {
      const { from, text } = (await request.json()) as Message;
      messages.push({ from, text, at: Date.now() });
      await this.ctx.storage.put("messages", messages.slice(-100));
    }
    return Response.json({ messages });
  }
}
