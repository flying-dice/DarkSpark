/**
 * Render the reference screens: compile the requirements' Swift prototype and draw every state in `states.ts`
 * with its own `--render`. These images are how Notes should look; nothing else produces them.
 *
 *   bun run reference                       # uses ~/Projects/neoc/apps/notes/requirements
 *   NOTES_REQUIREMENTS=/path/to/requirements bun run reference
 *
 * Needs macOS with the Swift toolchain. Output: design/out/reference/<name>-<light|dark>.png
 */
import { mkdir } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { schemes, screens } from "./states.ts";

const requirements = process.env.NOTES_REQUIREMENTS ?? join(homedir(), "Projects/neoc/apps/notes/requirements");
const source = join(requirements, "prototype/Notes.swift");
if (!(await Bun.file(source).exists())) {
  console.error(`Cannot find ${source}. Set NOTES_REQUIREMENTS to the requirements folder.`);
  process.exit(1);
}

const out = join(import.meta.dir, "out/reference");
await mkdir(out, { recursive: true });
const binary = join(tmpdir(), "darkspark-notes-prototype");
console.log("Compiling the Swift prototype…");
const build = Bun.spawnSync(["swiftc", "-parse-as-library", "-swift-version", "5", "-O", source, "-o", binary], { stderr: "pipe" });
if (build.exitCode !== 0) {
  console.error(build.stderr.toString());
  process.exit(1);
}

let failed = 0;
for (const scheme of schemes) {
  for (const screen of screens) {
    const file = join(out, `${screen.name}-${scheme}.png`);
    const run = Bun.spawnSync([binary, "--render", file, "--size", `${screen.width}x${screen.height}`, "--appearance", scheme, "--keys", screen.keys], { stderr: "pipe" });
    if (run.exitCode !== 0) { failed++; console.error(`✗ ${screen.name}-${scheme}: ${run.stderr.toString().trim()}`); }
  }
}
console.log(`Rendered ${screens.length * schemes.length - failed} reference screens to ${out}`);
process.exit(failed ? 1 : 0);
