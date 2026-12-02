import ApplicationFactory from "../ApplicationFactory.ts";
import { McpRequestData, looseObject } from "../schemas/index.ts";
import { operation, readJson } from "./http.ts";

/** `POST /mcp` — stateless MCP (Streamable HTTP) for agents. */
export const Mcp = ApplicationFactory.createHandlers(
  operation("callMcp", "Handle a stateless MCP request", looseObject, {
    request: McpRequestData, extraResponses: { 202: { description: "Notification accepted" } },
  }),
  async (c) => {
    const result = await c.var.app.mcp.handle(await readJson(c));
    return result === null ? c.body(null, 202) : c.json(result);
  },
);
