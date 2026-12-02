/** Environment-derived settings, read once at startup. */
export const config = {
  /** Control API, MCP and GUI. */
  port: Number(process.env.PORT ?? 3000),
  /** Worker ingress (host- or path-routed traffic to deployed apps). */
  workerPort: Number(process.env.WORKER_PORT ?? 8787),
  host: process.env.CONTROL_HOST ?? "0.0.0.0",
  dev: process.env.NODE_ENV !== "production",
  stateDir: process.env.STATE_DIR ?? "/data",
  appHostSuffix: `.${(process.env.APP_HOST_SUFFIX ?? "localhost").toLowerCase()}`,
  /** Set when a single local celld peer is used instead of node-a/b/c. */
  peerAddr: process.env.CELLD_PEER_ADDR,
  peerInternalAddr: process.env.CELLD_PEER_INTERNAL_ADDR,
};
