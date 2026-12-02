import { defineConfig } from "orval";

export default defineConfig({
  control: {
    input: { target: "openapi.json" },
    output: {
      target: "src/client/api.ts",
      client: "swr",
      override: { mutator: { path: "src/client/fetcher.ts", name: "customFetch" } },
    },
  },
});
