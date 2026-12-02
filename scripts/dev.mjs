import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const missing = ["celld", "minio"].filter((binary) => !Bun.which(binary));
if (missing.length) {
  console.error(`Missing local executables: ${missing.join(", ")}. See the README for setup.`);
  process.exit(1);
}

const local = resolve(".celld-local");
const address = "127.0.0.1";
const bucket = `${address}:9000`;
const worker = `${address}:9876`;
const operator = `${address}:9877`;
const user = process.env.CELLD_S3_USER ?? "celld-local";
const password = process.env.CELLD_S3_PASSWORD ?? "celld-local-dev-only";
const storage = {
  ...process.env,
  CELLD_BUCKET: "s3://celld-local",
  S3_ENDPOINT: `http://${bucket}`,
  AWS_REGION: "us-east-1",
  AWS_ACCESS_KEY_ID: user,
  AWS_SECRET_ACCESS_KEY: password,
};
delete storage.AWS_SESSION_TOKEN;
const state = resolve(local, "control");
const bucketData = resolve(local, "bucket");
const peerData = resolve(local, "peer");
await Promise.all([state, bucketData, peerData].map((directory) => mkdir(directory, { recursive: true })));

const children = [];
const stopped = Promise.withResolvers();
let stopping = false;
function stop(message) {
  stopping = true;
  stopped.resolve(message);
}
process.once("SIGINT", () => stop());
process.once("SIGTERM", () => stop());

function start(cmd, env) {
  const child = Bun.spawn({ cmd, env, stdout: "inherit", stderr: "inherit" });
  children.push(child);
  child.exited.then((code) => stop(`${cmd[0]} exited with code ${code}.`));
}

async function waitForControl() {
  const deadline = Date.now() + 150_000;
  while (!stopping && Date.now() < deadline) {
    try {
      const response = await fetch(`http://${address}:3000/healthz`, { signal: AbortSignal.timeout(1000) });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // The control service may still be starting.
    }
    await Bun.sleep(250);
  }
  if (!stopping) throw new Error("The control service did not become ready.");
}

try {
  start(["minio", "server", "--address", bucket, "--console-address", `${address}:9001`, bucketData], {
    ...process.env, MINIO_ROOT_USER: user, MINIO_ROOT_PASSWORD: password,
  });
  start([process.execPath, "apps/web/src/index.ts"], {
    ...storage, STATE_DIR: state, CONTROL_HOST: address,
    CELLD_PEER_ADDR: worker, CELLD_PEER_INTERNAL_ADDR: operator,
  });
  await waitForControl();
  if (!stopping) start(["celld"], {
    ...storage, CELLD_ADDR: worker, CELLD_INTERNAL_ADDR: operator, CELLD_ADVERTISE: operator,
    CELLD_WATCH: peerData, CELLD_DURABILITY: "bucket", CELLD_DEPLOY_POLL_S: "2", CELLD_READY_FLEET_GATE_MS: "0",
  });
  const failure = await stopped.promise;
  if (failure) throw new Error(failure);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  for (const child of children.reverse()) {
    if (child.exitCode === null) child.kill("SIGTERM");
    await child.exited;
  }
}
