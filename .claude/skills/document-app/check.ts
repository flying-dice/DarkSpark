/**
 * Check an app's documentation against the document-app skill.
 *
 *   bun .claude/skills/document-app/check.ts kv-counter      # examples/kv-counter
 *   bun .claude/skills/document-app/check.ts ./path/to/app   # any app package
 *
 * Failures (exit 1): README shape, a route, binding or cron missing from the README, a README route that the API
 * document does not have, an operation without operationId or summary, a missing examples/README.md row, a broken
 * image. Warnings (exit 0): style.md hits and undescribed fields. Read each warning and fix the real ones.
 */
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

interface Config {
  app?: string;
  resources?: Record<string, string>;
  services?: Record<string, string>;
  crons?: string[];
  specs?: { name: string; file: string }[];
}
interface Operation {
  operationId?: string;
  summary?: string;
  parameters?: { name: string; in: string; description?: string; schema?: { description?: string } }[];
}
interface Schema {
  description?: string;
  properties?: Record<string, Schema>;
}
interface ApiDocument {
  paths?: Record<string, Record<string, Operation>>;
  components?: { schemas?: Record<string, Schema> };
}

const METHODS = ["get", "put", "post", "delete", "patch", "head", "options"];
const failures: string[] = [];
const warnings: string[] = [];
const fail = (message: string) => failures.push(message);
const warn = (message: string) => warnings.push(message);

const target = process.argv[2];
if (!target) {
  console.error("Usage: bun .claude/skills/document-app/check.ts <example-name|directory>");
  process.exit(2);
}
const directory = existsSync(resolve(target)) ? resolve(target) : resolve("examples", target);
const packageFile = Bun.file(join(directory, "package.json"));
if (!(await packageFile.exists())) {
  console.error(`No package.json in ${directory}.`);
  process.exit(2);
}
const pkg = (await packageFile.json()) as { description?: string; darkspark?: Config };
const config = pkg.darkspark;
if (!config?.app) {
  console.error(`${directory}/package.json needs a "darkspark": { "app": "<name>" } field.`);
  process.exit(2);
}
const appName = config.app;

// ---- README shape -------------------------------------------------------------------------------------------------

const readmeFile = Bun.file(join(directory, "README.md"));
const readme = (await readmeFile.exists()) ? await readmeFile.text() : "";
if (!readme) fail(`README.md is missing in ${directory}.`);

/** README lines with fenced code blocks blanked out, so structure and style checks see prose only. */
const prose = (() => {
  let fenced = false;
  return readme.split("\n").map((line) => {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      return "";
    }
    return fenced ? "" : line;
  });
})();

const chapters: { number: number; name: string; start: number; end: number }[] = [];
prose.forEach((line, index) => {
  const match = /^## (\d+) - (.+?)\s*$/.exec(line);
  if (match) chapters.push({ number: Number(match[1]), name: match[2] ?? "", start: index, end: prose.length });
});
chapters.forEach((chapter, index) => {
  const next = chapters[index + 1];
  if (next) chapter.end = next.start;
});
const chapterText = (name: string) => {
  const chapter = chapters.find((c) => c.name === name);
  return chapter ? prose.slice(chapter.start, chapter.end).join("\n") : "";
};

if (readme) {
  const title = prose.find((line) => line.startsWith("# "));
  if (title?.slice(2).trim() !== appName) fail(`The title must be "# ${appName}" (the darkspark.app name).`);

  const tocIndex = prose.findIndex((line) => /^## Table of Contents\s*$/.test(line));
  const ruleIndex = prose.findIndex((line, index) => index > tocIndex && line.trim() === "---");
  if (tocIndex < 0) fail("The README has no '## Table of Contents'.");
  else if (ruleIndex < 0 || (chapters[0] && ruleIndex > chapters[0].start)) {
    fail("Put a '---' rule between the Table of Contents and chapter 1.");
  } else {
    const toc = prose.slice(tocIndex, ruleIndex).join("\n");
    for (const chapter of chapters) {
      if (!toc.includes(`${chapter.number} - ${chapter.name}`)) {
        fail(`The Table of Contents does not list "${chapter.number} - ${chapter.name}".`);
      }
    }
  }

  chapters.forEach((chapter, index) => {
    if (chapter.number !== index + 1) fail(`Chapter "${chapter.name}" is numbered ${chapter.number}, expected ${index + 1}.`);
  });

  const hasPage = existsSync(join(directory, "public/index.html"));
  const expected = [
    "What It Is For",
    "Deploy It",
    ...(hasPage ? ["The Page"] : []),
    "Routes Reference",
    "Common Tasks",
    "Troubleshooting",
    "Need Help?",
  ];
  const actual = chapters.map((c) => c.name).filter((name) => expected.includes(name) || name === "The Page");
  if (actual.join("|") !== expected.join("|")) {
    fail(`Chapters must be, in order: ${expected.join(", ")}. Found: ${chapters.map((c) => c.name).join(", ") || "none"}.`);
  }
  if (chapters.at(-1)?.name !== "Need Help?") fail('The last chapter must be "Need Help?".');
}

// ---- API document and routes coverage -----------------------------------------------------------------------------

const routesText = chapterText("Routes Reference");
const routeRows = routesText.split("\n").filter((line) => line.trimStart().startsWith("|"));
const specEntry = config.specs?.find((spec) => spec.file.endsWith(".json"));
const hasHonoApp = existsSync(join(directory, "src/app.ts"));
let documented = new Set<string>();

if (!specEntry) {
  if (hasHonoApp) fail('src/app.ts exists but package.json lists no API document. Add "specs": [{ "name": "api", "file": "openapi.json" }].');
  else warn("No API document (no src/app.ts). The Routes Reference table is the only route reference: keep it exact.");
} else {
  const specFile = Bun.file(join(directory, specEntry.file));
  if (!(await specFile.exists())) {
    fail(`${specEntry.file} is listed in darkspark.specs but missing. Run \`bun run spec ${appName}\`.`);
  } else {
    const spec = (await specFile.json()) as ApiDocument;
    documented = new Set<string>();
    for (const [path, item] of Object.entries(spec.paths ?? {})) {
      for (const method of METHODS) {
        const operation = item[method];
        if (!operation) continue;
        const route = `${method.toUpperCase()} ${path}`;
        documented.add(route);
        if (!operation.operationId) fail(`${route} has no operationId in ${specEntry.file}. Set it in describeRoute.`);
        if (!operation.summary) fail(`${route} has no summary in ${specEntry.file}. Set it in describeRoute.`);
        for (const parameter of operation.parameters ?? []) {
          if (!parameter.description && !parameter.schema?.description) {
            warn(`${route}: ${parameter.in} parameter "${parameter.name}" has no description.`);
          }
        }
        if (readme) {
          const row = routeRows.find((line) => line.includes(`\`${route}\``));
          if (!row) fail(`Routes Reference has no row for \`${route}\`.`);
          else if (operation.operationId && !row.includes(`\`${operation.operationId}\``)) {
            fail(`The row for \`${route}\` must name its operation \`${operation.operationId}\`.`);
          }
        }
      }
    }
    for (const [name, schema] of Object.entries(spec.components?.schemas ?? {})) {
      for (const [property, value] of Object.entries(schema.properties ?? {})) {
        if (!value.description) warn(`Schema ${name}.${property} has no description.`);
      }
    }
  }
}

if (readme && documented.size > 0) {
  for (const row of routeRows) {
    const match = /`((?:GET|PUT|POST|DELETE|PATCH|HEAD|OPTIONS) \/[^`]*)`/.exec(row);
    if (match?.[1] && !documented.has(match[1])) fail(`Routes Reference lists \`${match[1]}\`, which the API document does not have.`);
  }
}

// ---- Bindings and crons -------------------------------------------------------------------------------------------

if (readme) {
  for (const alias of [...Object.keys(config.resources ?? {}), ...Object.keys(config.services ?? {})]) {
    if (!routesText.includes(`\`env.${alias}\``)) fail(`Routes Reference does not list the binding \`env.${alias}\`.`);
  }
  for (const cron of config.crons ?? []) {
    if (!routesText.includes(`\`${cron}\``)) fail(`Routes Reference does not list the cron \`${cron}\` under Handlers.`);
  }
  for (const target of Object.values(config.services ?? {})) {
    if (!chapterText("Deploy It").includes(`\`${target}\``)) fail(`Deploy It does not say that the app \`${target}\` must exist first.`);
  }
}

// ---- Examples index -----------------------------------------------------------------------------------------------

const indexFile = Bun.file(join(dirname(directory), "README.md"));
if (basename(dirname(directory)) === "examples" && (await indexFile.exists())) {
  const folder = basename(directory);
  if (!(await indexFile.text()).includes(`[\`${appName}\`](${folder})`)) {
    fail(`examples/README.md has no row for [\`${appName}\`](${folder}).`);
  }
}

// ---- Images -------------------------------------------------------------------------------------------------------

for (const match of readme.matchAll(/!\[([^\]]*)\]\(([^)\s]+)/g)) {
  const [, alt, path] = match;
  if (!alt?.trim()) fail(`Image ${path} has no alt text.`);
  if (path && !/^https?:/.test(path) && !existsSync(join(directory, path))) fail(`Image ${path} does not exist.`);
  if (path?.startsWith("public/")) fail(`Image ${path} is in public/. Move it to images/, the deploy script uploads public/ as text.`);
}

// ---- Style (warnings) ---------------------------------------------------------------------------------------------

const STYLE: [RegExp, string][] = [
  [/\b\w+'(?:t|s|re|ve|ll|d)\b/i, "contraction or 's possessive (write 'the X of the Y')"],
  [/\b(?:has|have) been\b/i, "present perfect"],
  [/\b(?:should|would|may|might|could)\b/i, "modal verb (use can, will or must)"],
  [/;/, "semicolon (write two sentences)"],
  [/—/, "em-dash (write two sentences)"],
  [/\b(?:simply|easily|seamlessly|robust|powerful|crucial|in order to)\b/i, "importance word"],
  [/\b(?:check|verify|confirm|validate|ensure|config)\b/i, "use 'make sure that' or 'configuration'"],
  [/\b(?:endpoint|swagger|dashboard|control plane)\b/i, "use the term from the style.md table"],
];
const words = (sentence: string) => sentence.split(/\s+/).filter(Boolean).length;
prose.forEach((raw, index) => {
  if (/^\s*(?:#|\||---)/.test(raw) || !raw.trim()) return;
  const line = raw.replace(/`[^`]*`/g, "CODE").replace(/\]\([^)]*\)/g, "]");
  for (const [pattern, rule] of STYLE) {
    const hit = pattern.exec(line);
    if (hit) warn(`README.md:${index + 1}: "${hit[0]}": ${rule}`);
  }
  const procedure = /^\s*\d+\.\s/.test(raw);
  const limit = procedure ? 20 : 25;
  for (const sentence of line.replace(/^\s*(?:[-*]|\d+\.)\s+/, "").split(/(?<=[.!?])\s+/)) {
    if (words(sentence) > limit) warn(`README.md:${index + 1}: sentence has ${words(sentence)} words (limit ${limit}).`);
  }
});

// ---- Report -------------------------------------------------------------------------------------------------------

for (const message of warnings) console.log(`warn  ${message}`);
for (const message of failures) console.log(`FAIL  ${message}`);
console.log(`${appName}: ${failures.length} failure(s), ${warnings.length} warning(s).`);
process.exit(failures.length ? 1 : 0);
