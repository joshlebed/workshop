// Exercise the same filters as PR CI and the actual push triggers. Keep release
// selection separate from TestFlight's native fingerprint decision.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { parse } from "yaml";
import { classify } from "./detect-changes.mjs";

const read = (path) => parse(readFileSync(path, "utf8"));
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
  const { dependencies } = read(`${root}/package.json`);
  const files = [`${root}/app/_layout.tsx`, "pnpm-lock.yaml"];
  for (const [dep, version] of Object.entries(dependencies)) {
    if (!version.startsWith("workspace:")) continue;
    const dir = packages.get(dep);
    assert(dir, `Unknown workspace dependency ${dep}`);
    files.push(`${dir}/src/probe.ts`);
  }
  for (const file of files) assert(change(file)[flag], `Include ${file} in the ${app} Metro check`);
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
console.log("Both Metro checks and all four release workflows cover their runtime workspaces.");
