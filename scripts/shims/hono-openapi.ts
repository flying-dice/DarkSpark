/**
 * Runtime stand-in for `hono-openapi`, swapped in by `scripts/deploy.ts`.
 *
 * Routes keep their `describeRoute(...)` metadata for `bun run spec`, which uses
 * the real library. Inside the Worker nothing reads that metadata, so these
 * helpers do nothing and the schema-conversion code stays out of the bundle.
 * Request validation is real: `validator` is the standard-schema validator.
 */
import { sValidator } from "@hono/standard-validator";
import type { MiddlewareHandler } from "hono";

export const describeRoute = (_specification: unknown): MiddlewareHandler => (_c, next) => next();
export const resolver = <T>(schema: T): T => schema;
export const validator = sValidator;
