/**
 * Dumps the OpenAPI schema from the Hono app without starting a server.
 * Feeds Orval to generate src/client/api.ts.
 *
 *   bun scripts/schema.ts                # stdout
 *   bun scripts/schema.ts openapi.json   # file
 */
import { writeFileSync } from "node:fs";
import { app } from "../src/server/app.ts";

const res = await app.fetch(new Request("http://localhost/v3/api-docs"));
if (!res.ok) {
  console.error(`Failed to generate schema: ${res.status} ${res.statusText}`);
  process.exit(1);
}
const schema = await res.text();
const outFile = process.argv[2];
if (outFile) {
  writeFileSync(outFile, schema, "utf-8");
  console.error(`OpenAPI schema written to ${outFile}`);
} else {
  process.stdout.write(schema);
}
