/** Dev entry point: hot-reloading server on PORT (default 5173). */
process.env.NODE_ENV = process.env.NODE_ENV ?? "development";
const proc = Bun.spawn(["bun", "--hot", "src/index.ts"], { stdout: "inherit", stderr: "inherit", stdin: "inherit" });
process.exit(await proc.exited);
