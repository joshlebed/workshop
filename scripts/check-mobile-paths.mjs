// Exercise the same filters as PR CI and the actual push triggers. Keep release
// selection separate from TestFlight's native fingerprint decision.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { parse } from "yaml";
import { classify } from "./detect-changes.mjs";

const read = (path) => parse(readFileSync(path, "utf8"));
// A seed for a different key cannot warm the first PR build. Exercise the
// actual action, triggers and PR routing together when adding a new input.
const action = "./.github/actions/metro-ios";
const seed = read(".github/workflows/seed-metro.yml");
const ci = read(".github/workflows/ci.yml");
const cache = read(`${action}/action.yml`).runs.steps.find((step) =>
  step.uses?.startsWith("actions/cache@"),
).with;
assert.equal(cache.path, "/tmp/metro-cache");
assert.equal(cache["restore-keys"], undefined, "Do not restore across configuration changes");
assert.match(cache.key, /inputs\.app/);
assert.deepEqual(seed.on.push.branches, ["main"]);
assert.equal(seed.jobs.seed.if, "github.ref == 'refs/heads/main'");
assert(seed.jobs.seed.steps.some((step) => step.uses === action));
const inputs = [...cache.key.matchAll(/'([^']+)'/g)].map((match) => match[1]);
for (const input of inputs)
  assert(seed.on.push.paths.includes(input), `Seed the Metro cache when ${input} changes`);

// Browser smoke keeps the same rules for its own web entry.
const smokeAction = "./.github/actions/browser-smoke";
const webCache = read(`${smokeAction}/action.yml`).runs.steps.find((step) =>
  step.uses?.startsWith("actions/cache@"),
).with;
assert.equal(webCache.path, cache.path);
assert.equal(webCache["restore-keys"], undefined, "Do not restore across configuration changes");
assert.equal(
  webCache.key.slice(webCache.key.indexOf("hashFiles")),
  cache.key.slice(cache.key.indexOf("hashFiles")).replace("metro-ios", "browser-smoke"),
  "Hash the same inputs for the web and iOS caches",
);
assert(seed.on.push.paths.includes(".github/actions/browser-smoke/action.yml"));
assert(seed.jobs["seed-web"].steps.some((step) => step.uses === smokeAction));
assert(ci.jobs["browser-smoke"].steps.some((step) => step.uses === smokeAction));
// Smoke blocks merges only while the gate both needs it and reads its result.
assert(ci.jobs.quality.needs.includes("browser-smoke"));
assert.match(ci.jobs.quality.steps[0].env.SMOKE, /needs\.browser-smoke\.result/);

// Releases skip Android, so this is the only proof its bundles still build.
const android = read(".github/workflows/android-bundle.yml");

const packages = new Map(
  readdirSync("packages", { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const root = `packages/${d.name}`;
      return [read(`${root}/package.json`).name, root];
    }),
);
const change = (filename) => classify([{ filename }], 1);
for (const [app, flag, suffix] of [
  ["workshop", "mobile", ""],
  ["highscore", "highscore_mobile", "-highscore"],
]) {
  const root = `apps/${app}`;
  const job = ci.jobs[`mobile-bundle${suffix}`];
  assert(job.steps.some((step) => step.uses === action && step.with.app === app));
  assert(seed.jobs.seed.strategy.matrix.app.includes(app));
  for (const file of [
    "pnpm-lock.yaml",
    "patches/probe.patch",
    ".nvmrc",
    "pnpm-workspace.yaml",
    "packages/shared/package.json",
    ".github/actions/metro-ios/action.yml",
    `${root}/metro.config.js`,
    `${root}/babel.config.js`,
    `${root}/app.config.ts`,
  ]) {
    assert(change(file)[flag], `Run the ${app} Metro check for ${file}`);
    assert(
      inputs.some((pattern) => matchesGlob(file, pattern)),
      `Hash ${file} in the Metro key`,
    );
  }
  const { dependencies } = read(`${root}/package.json`);
  const files = [`${root}/app/_layout.tsx`, "pnpm-lock.yaml"];
  for (const [dep, version] of Object.entries(dependencies)) {
    if (!version.startsWith("workspace:")) continue;
    const dir = packages.get(dep);
    assert(dir, `Unknown workspace dependency ${dep}`);
    files.push(`${dir}/src/probe.ts`);
  }
  for (const file of files) assert(change(file)[flag], `Include ${file} in the ${app} Metro check`);
  assert(android.jobs.bundle.strategy.matrix.app.includes(app));
  for (const file of files)
    assert(
      android.on.push.paths.some((pattern) => matchesGlob(file, pattern)),
      `Include ${file} in the Android bundle check`,
    );
  for (const job of ["deploy-mobile", "testflight"]) {
    const name = `.github/workflows/${job}${suffix}.yml`;
    const patterns = read(name).on.push.paths;
    for (const file of files) {
      assert(
        patterns.some((pattern) => matchesGlob(file, pattern)),
        `Include ${file} in ${name}`,
      );
    }
  }
}
assert.equal(change("apps/highscore/app/index.tsx").mobile, false);
assert.equal(change("apps/workshop/app/index.tsx").highscore_mobile, false);
assert.equal(change("docs/setup.md").code, false);
assert.equal(change("docs/setup.md").smoke, false);
for (const file of [
  "apps/backend/src/app.ts",
  "packages/ui/src/index.ts",
  "tests/smoke/workshop.spec.ts",
  "scripts/smoke.mjs",
]) {
  assert.equal(change(file).smoke, true, file);
}
assert.equal(change("packages/api-client/src/signupAcquisition.ts").mobile, true);
assert.equal(
  classify([{ filename: "docs/note.md", previous_filename: "packages/ui/src/menu.ts" }], 1).mobile,
  true,
);
assert(Object.values(classify([{ filename: "docs/only.md" }], 2)).every(Boolean));
console.log("The Metro, Android and all four release workflows cover their runtime workspaces.");
