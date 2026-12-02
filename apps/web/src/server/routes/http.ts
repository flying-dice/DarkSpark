import type { Context } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import type { z } from "zod";
import { HttpError } from "../errors.ts";
import { ErrorData } from "../schemas/index.ts";

const limit = 4 * 1024 * 1024;

/** Read a JSON object body (≤ 4 MiB); throws {@link HttpError} 415/413/400. */
export async function readJson(c: Context): Promise<Record<string, unknown> & any> {
  if (c.req.header("content-type")?.split(";")[0] !== "application/json") {
    throw new HttpError(415, "Send Content-Type: application/json.");
  }
  const reader = c.req.raw.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          void reader.cancel().catch(() => {});
          throw new HttpError(413, "Request exceeds 4 MiB.");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  try {
    const valid = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!valid || typeof valid !== "object" || Array.isArray(valid)) throw new Error();
    return valid;
  } catch {
    throw new HttpError(400, "Send a valid JSON object.");
  }
}

const json = (schema: z.ZodType) => ({ "application/json": { schema: resolver(schema) } });
export const pathParameter = (name: string) => ({ in: "path" as const, name, required: true, schema: { type: "string" as const } });
export const appParameter = pathParameter("app");
export const idParameter = pathParameter("id");

interface OperationOptions {
  status?: number;
  request?: z.ZodType;
  parameters?: Parameters<typeof describeRoute>[0] extends infer O ? (O extends { parameters?: infer P } ? P : never) : never;
  extraResponses?: Record<number, { description: string; content?: ReturnType<typeof json> }>;
}

/** `describeRoute` with the conventions shared by every route: one success response, JSON errors. */
export function operation(operationId: string, description: string, schema: z.ZodType,
  { status = 200, request, parameters, extraResponses }: OperationOptions = {}) {
  return describeRoute({
    operationId, summary: description, parameters,
    requestBody: request && { required: true, content: json(request) },
    responses: {
      [status]: { description, content: json(schema) },
      default: { description: "Request failed", content: json(ErrorData) },
      ...extraResponses,
    },
  });
}
export { json };

/** A path parameter; the router guarantees it exists, so absence is a 404. */
export function param(c: Context, name: string): string {
  const value = c.req.param(name);
  if (value === undefined) throw new HttpError(404, "Route not found.");
  return value;
}
