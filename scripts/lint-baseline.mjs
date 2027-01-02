// The lint rules shipped code doesn't meet everywhere yet. lint-baseline.json
// holds how often each file breaks each rule today, and those numbers only go
// down. Biome holds every rule the code already meets.
//
//   node scripts/lint-baseline.mjs            part of `pnpm lint`: fails when a
//       count goes up. Lowers the baseline when counts go down (on CI it only
//       says so).
//   node scripts/lint-baseline.mjs --update   `pnpm lint:baseline`: also accepts
//       code moved between files, as long as no rule's total goes up.
//
// After a merge conflict in lint-baseline.json, take main's copy and update it:
//   git checkout origin/main -- lint-baseline.json && pnpm lint:baseline
// When an oxlint upgrade finds more in the same code, delete the file and run
// `pnpm lint:baseline` to start it again. Say so in the PR.
//
// Oxlint (rules in .oxlintrc.json) finds the type and promise problems; tsrs is
// the type checker it runs them on.
import { spawnSync } from "node:child_process";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const BASELINE = "lint-baseline.json";
const CONFIG = ".oxlintrc.json";
const ASSERTION = "typescript/no-unsafe-type-assertion";
const LENGTH = "max-file-lines";
const LINE_LIMIT = 500;
// A long file's ceiling is its length rounded up to this, so a small fix fits.
const LINE_STEP = 100;

const FIXES = {
  [ASSERTION]:
    "Check the value instead of asserting its type: a Zod schema (packages/shared/src/auth.ts), a type guard, or isRecord.",
  "typescript/no-misused-promises":
    "Await the promise, or pass a function that returns nothing and handles the failure itself.",
  "typescript/switch-exhaustiveness-check": "Add the missing cases, or a default.",
  [LENGTH]: "Move part of the file into a new module.",
};

/** Shipped source: no tests, test helpers or generated files. */
export function sourceFiles(cwd) {
  return globSync(
    [
      "apps/*/{app,src,functions}/**/*.{ts,tsx}",
      "packages/*/src/**/*.{ts,tsx}",
      "functions/**/*.ts",
    ],
    { cwd },
  )
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => !/\.test\.tsx?$|\.generated\.|\/src\/test\/|\/node_modules\//.test(file))
    .sort();
}

function lint(cwd, files) {
  const bin = join(
    dirname(createRequire(import.meta.url).resolve("oxlint/package.json")),
    "bin/oxlint",
  );
  const run = spawnSync(
    process.execPath,
    [bin, "-c", CONFIG, "--type-aware", "-f", "json", ...files],
    { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  try {
    return JSON.parse(run.stdout).diagnostics;
  } catch {
    throw new Error(`oxlint did not run:\n${run.error ?? ""}${run.stderr}${run.stdout}`);
  }
}

/** What each file breaks: `{ "<rule> <file>": { count, details } }`. */
export function measure(cwd) {
  const files = sourceFiles(cwd);
  if (!files.length) throw new Error("No source files. Run this from the repository root.");
  const rules = Object.keys(JSON.parse(readFileSync(join(cwd, CONFIG), "utf8")).rules);
  const found = {};
  for (const { code, message, filename, labels } of lint(cwd, files)) {
    const rule = code?.replace(/\((.*)\)$/, "/$1");
    const at = labels?.[0]?.span;
    if (!rules.includes(rule) || !at) throw new Error(`oxlint: ${filename ?? ""} ${message}`);
    const file = filename.replaceAll("\\", "/");
    // `as Href` is only a narrowing where Expo has generated its route types,
    // which the dev server does and CI doesn't. Counting it would give each a
    // different number.
    const text = readFileSync(join(cwd, file)).subarray(at.offset, at.offset + at.length);
    if (rule === ASSERTION && /\bas Href$/.test(text.toString())) continue;
    const key = `${rule} ${file}`;
    found[key] ??= { count: 0, details: [] };
    const entry = found[key];
    entry.count++;
    entry.details.push(`${file}:${at.line}:${at.column} ${message}`);
  }
  for (const file of files) {
    const lines = readFileSync(join(cwd, file), "utf8").replace(/\n$/, "").split("\n").length;
    if (lines <= LINE_LIMIT) continue;
    found[`${LENGTH} ${file}`] = {
      count: Math.ceil(lines / LINE_STEP) * LINE_STEP,
      details: [`${file} has ${lines} lines`],
    };
  }
  return found;
}

const ruleOf = (key) => key.slice(0, key.indexOf(" "));
const fileOf = (key) => key.slice(key.indexOf(" ") + 1);

export function totals(counts) {
  const sums = {};
  for (const [key, count] of Object.entries(counts)) {
    sums[ruleOf(key)] = (sums[ruleOf(key)] ?? 0) + count;
  }
  return sums;
}

/** Entries above and below the baseline, and the rules whose total went up. */
export function compare(baseline, counts) {
  const up = Object.keys(counts).filter((key) => counts[key] > (baseline[key] ?? 0));
  const down = Object.keys(baseline).filter((key) => (counts[key] ?? 0) < baseline[key]);
  const before = totals(baseline);
  const raised = Object.entries(totals(counts))
    .filter(([rule, sum]) => sum > (before[rule] ?? 0))
    .map(([rule]) => rule);
  return { up, down, raised };
}

function explain(key, { count, details }, allowed) {
  const rule = ruleOf(key);
  const allows =
    rule === LENGTH
      ? `the limit for ${allowed ? "this file" : "a new file"} is ${allowed ?? LINE_LIMIT}`
      : `found ${count}, the baseline allows ${allowed ?? 0}`;
  return [
    `${fileOf(key)}: ${rule}, ${allows}`,
    ...details.map((d) => `    ${d}`),
    `    Fix: ${FIXES[rule] ?? "See the rule's documentation."}`,
  ].join("\n");
}

export function readBaseline(cwd) {
  const text = readFileSync(join(cwd, BASELINE), "utf8");
  if (/^(<{7}|={7}|>{7})/m.test(text)) {
    throw new Error(
      `${BASELINE} has merge conflicts. Run: git checkout origin/main -- ${BASELINE} && pnpm lint:baseline`,
    );
  }
  return JSON.parse(text);
}

function write(cwd, counts) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(join(cwd, BASELINE), `${JSON.stringify(sorted, null, 2)}\n`);
}

function main() {
  const started = performance.now();
  const cwd = process.cwd();
  const update = process.argv.includes("--update");
  const found = measure(cwd);
  const counts = Object.fromEntries(Object.entries(found).map(([key, { count }]) => [key, count]));
  const summary = () =>
    `${Object.entries(totals(counts))
      .map(([rule, sum]) =>
        rule === LENGTH
          ? `${Object.keys(counts).filter((k) => ruleOf(k) === LENGTH).length} files over ${LINE_LIMIT} lines`
          : `${rule} ${sum}`,
      )
      .join(", ")} (${((performance.now() - started) / 1000).toFixed(1)}s)`;

  if (update && !existsSync(join(cwd, BASELINE))) {
    write(cwd, counts);
    console.log(`Started ${BASELINE}: ${summary()}`);
    return;
  }

  const baseline = readBaseline(cwd);
  const { up, down, raised } = compare(baseline, counts);
  const failing = update ? up.filter((key) => raised.includes(ruleOf(key))) : up;
  if (failing.length) {
    for (const key of failing) console.error(`${explain(key, found[key], baseline[key])}\n`);
    console.error(
      update
        ? `${BASELINE} is unchanged: the total for ${raised.join(", ")} went up. Fix the new ones above and run this again.`
        : `Lint counts went up. Fix the new ones above; the older ones in those files can stay.
If you only moved code between files, run \`pnpm lint:baseline\` and commit ${BASELINE}.
For one that has to stay, add \`// oxlint-disable-next-line <rule> -- <reason>\` above it.`,
    );
    process.exitCode = 1;
    return;
  }

  if (up.length || down.length) {
    if (process.env.CI && !update) {
      console.log(
        `::notice file=${BASELINE}::${down.length} lint counts went down. Run \`pnpm lint:baseline\` and commit ${BASELINE} to keep them down.`,
      );
    } else {
      write(cwd, counts);
      console.log(`Updated ${BASELINE}. Commit it with your change.`);
    }
  }
  console.log(`Lint baseline holds: ${summary()}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
