/**
 * Put each reference render beside the web screenshot, light and dark, in one page you can open and flip through.
 * Run `bun run reference` and `bun run screens` first.   Output: design/out/compare.html
 */
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { schemes, screens } from "./states.ts";

const out = join(import.meta.dir, "out");
const have = async (dir: string) => new Set(await readdir(join(out, dir)).catch(() => []));
const reference = await have("reference");
const captured = await have("screens");

const cell = (dir: string, set: Set<string>, file: string, label: string) =>
  set.has(file) ? `<figure><img src="${dir}/${file}" alt="${label}"><figcaption>${label}</figcaption></figure>` : `<figure class="missing"><figcaption>${label}: not rendered</figcaption></figure>`;

const sections = screens.map((screen) => `
  <section id="${screen.name}">
    <h2>${screen.name} <small>${screen.width}×${screen.height} · keys: <code>${screen.keys}</code></small></h2>
    ${schemes.map((scheme) => {
      const file = `${screen.name}-${scheme}.png`;
      return `<div class="pair ${scheme}"><div class="scheme">${scheme}</div>${cell("reference", reference, file, "Should look like (Swift prototype)")}${cell("screens", captured, file, "Web app")}</div>`;
    }).join("")}
  </section>`).join("");

await Bun.write(join(out, "compare.html"), `<!doctype html><meta charset="utf-8"><title>Notes: design vs web</title>
<style>
  body { font: 14px system-ui, sans-serif; margin: 24px; background: #e9e9ee; color: #111; }
  nav { display: flex; flex-wrap: wrap; gap: 6px 12px; margin-bottom: 24px; font-size: 12px; }
  section { margin-bottom: 40px; } h2 { margin: 0 0 12px; font-size: 18px; } h2 small { font-weight: 400; color: #666; font-size: 12px; }
  .pair { display: grid; grid-template-columns: 56px 1fr 1fr; gap: 12px; align-items: start; margin-bottom: 12px; }
  .scheme { writing-mode: vertical-rl; transform: rotate(180deg); color: #666; font-size: 12px; }
  figure { margin: 0; } figure img { width: 100%; height: auto; display: block; border: 1px solid #c8c8d0; border-radius: 6px; background: #fff; }
  figcaption { font-size: 11px; color: #666; margin-top: 4px; }
  .missing { border: 1px dashed #aaa; padding: 24px; text-align: center; border-radius: 6px; }
</style>
<h1>Notes: how it should look, and how the web app looks</h1>
<nav>${screens.map((s) => `<a href="#${s.name}">${relative("notes-", s.name)}</a>`).join("")}</nav>
${sections}`);
console.log(`Wrote ${join(out, "compare.html")} (${reference.size} reference, ${captured.size} web screens)`);
