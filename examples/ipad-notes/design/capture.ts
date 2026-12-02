/**
 * Screenshot the web app in every state of `states.ts`, in the app's demo mode (an offline copy of the
 * prototype's sample notes, on its fixed clock), at the same size and scale as the reference renders.
 *
 *   bun run screens                          # the app deployed at http://127.0.0.1:8787/apps/ipad-notes/
 *   NOTES_URL=http://host/apps/ipad-notes/ bun run screens
 *
 * Drives your installed Google Chrome. Output: design/out/screens/<name>-<light|dark>.png (2x)
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { schemes, screens } from "./states.ts";

const base = process.env.NOTES_URL ?? "http://127.0.0.1:8787/apps/ipad-notes/";
const only = process.argv.slice(2);
const out = join(import.meta.dir, "out/screens");
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: "chrome" });
let taken = 0;
for (const scheme of schemes) {
  for (const screen of screens) {
    if (only.length && !only.some((name) => screen.name.includes(name))) continue;
    const context = await browser.newContext({
      viewport: { width: screen.width, height: screen.height }, deviceScaleFactor: 2, colorScheme: scheme, timezoneId: "UTC", locale: "en-GB",
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${base}?demo=1&keys=${encodeURIComponent(screen.keys)}`);
    await page.waitForFunction(() => (window as unknown as { __ready?: boolean }).__ready === true, null, { timeout: 20_000 }).catch(() => errors.push("the app never reported ready"));
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(out, `${screen.name}-${scheme}.png`) });
    taken++;
    if (errors.length) console.error(`! ${screen.name}-${scheme}: ${errors.join("; ")}`);
    await context.close();
  }
}
await browser.close();
console.log(`Captured ${taken} screens to ${out}`);
