import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findings } from "./review-changes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const A = "packages/demo/src/a.ts";
const B = "packages/demo/src/b.ts";
const ASSERTION = "typescript/no-unsafe-type-assertion";

// Each fixture is one assertion the rule reports.
const claim = (name) =>
  `export const ${name} = JSON.parse("1") as unknown as { ${name}: string };\n`;

/** A small repository with the real oxlint, rules and script. */
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), "lint-baseline-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  copyFileSync(join(ROOT, ".oxlintrc.json"), join(dir, ".oxlintrc.json"));
  const write = (file, text) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  write("packages/demo/tsconfig.json", '{"compilerOptions":{"strict":true,"types":[]}}');
  const run = ({ update = false, ci = "" } = {}) => {
    const script = join(ROOT, "scripts/lint-baseline.mjs");
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [script, ...(update ? ["--update"] : [])],
      { cwd: dir, encoding: "utf8", env: { ...process.env, CI: ci } },
    );
    return { status, out: stdout + stderr };
  };
  const baseline = () => JSON.parse(readFileSync(join(dir, "lint-baseline.json"), "utf8"));
  return { write, run, baseline };
}

test("a new problem fails and says where it is and what to do", (t) => {
  const { write, run, baseline } = repo(t);
  write(A, claim("one"));
  assert.equal(run({ update: true }).status, 0);
  assert.deepEqual(baseline(), { [`${ASSERTION} ${A}`]: 1 });
  assert.equal(run({ ci: "true" }).status, 0);

  write(A, claim("one") + claim("two"));
  for (const update of [false, true]) {
    const { status, out } = run({ update, ci: "true" });
    assert.equal(status, 1);
    assert.match(
      out,
      /a\.ts: typescript\/no-unsafe-type-assertion, found 2, the baseline allows 1/,
    );
    assert.match(out, /a\.ts:2:\d+ Unsafe type assertion/);
    assert.match(out, /Fix: .*Zod schema/);
  }
  assert.match(run().out, /pnpm lint:baseline/);
  assert.deepEqual(baseline(), { [`${ASSERTION} ${A}`]: 1 });
});

test("a promise used as a condition and a missing switch case fail", (t) => {
  const { write, run } = repo(t);
  write(A, "export {};\n");
  run({ update: true });
  write(
    A,
    `declare function ready(): Promise<boolean>;
export const go = () => { if (ready()) return 1; return 0; };
export function name(kind: "a" | "b") { switch (kind) { case "a": return 1; } return 0; }
`,
  );
  const { status, out } = run();
  assert.equal(status, 1);
  assert.match(out, /a\.ts: typescript\/no-misused-promises, found 1, the baseline allows 0/);
  assert.match(out, /a\.ts: typescript\/switch-exhaustiveness-check, found 1/);
});

test("fewer problems lower the baseline, except on CI", (t) => {
  const { write, run, baseline } = repo(t);
  write(A, claim("one") + claim("two"));
  run({ update: true });
  write(A, claim("one"));

  const ci = run({ ci: "true" });
  assert.equal(ci.status, 0);
  assert.match(ci.out, /::notice .*pnpm lint:baseline/);
  assert.deepEqual(baseline(), { [`${ASSERTION} ${A}`]: 2 });

  assert.match(run().out, /Updated lint-baseline.json/);
  assert.deepEqual(baseline(), { [`${ASSERTION} ${A}`]: 1 });
});

test("moved code needs an update, and a move can't hide a new problem", (t) => {
  const { write, run, baseline } = repo(t);
  write(A, claim("one") + claim("two"));
  run({ update: true });
  write(A, claim("one"));
  write(B, claim("two"));
  assert.match(run().out, /If you only moved code between files, run `pnpm lint:baseline`/);
  assert.equal(run({ update: true }).status, 0);
  assert.deepEqual(baseline(), { [`${ASSERTION} ${A}`]: 1, [`${ASSERTION} ${B}`]: 1 });

  write(A, "export {};\n");
  write(B, claim("one") + claim("two") + claim("three"));
  assert.equal(run({ update: true }).status, 1);
});

test("files stay under 500 lines, and long ones under their own limit", (t) => {
  const { write, run, baseline } = repo(t);
  const lines = (n) => "export {};\n".repeat(n);
  write(A, lines(640));
  write(B, lines(500));
  run({ update: true });
  assert.deepEqual(baseline(), { [`max-file-lines ${A}`]: 700 });

  write(A, lines(700));
  assert.equal(run().status, 0);
  write(A, lines(701));
  assert.match(run().out, /the limit for this file is 700\n.*701 lines\n.*new module/);
  write(A, lines(640));
  write(B, lines(501));
  assert.match(run().out, /b\.ts: max-file-lines, the limit for a new file is 500/);
});

test("Expo's generated route types don't change the count", (t) => {
  const { write, run, baseline } = repo(t);
  write(A, 'type Href = "/" | "/inbox";\nexport const to = (p: string) => p as Href;\n');
  run({ update: true });
  assert.deepEqual(baseline(), {});
});

test("a conflicted baseline names the command that repairs it", (t) => {
  const { write, run } = repo(t);
  write(A, claim("one"));
  write("lint-baseline.json", "{\n<<<<<<< HEAD\n=======\n>>>>>>> main\n}\n");
  const { status, out } = run({ update: true });
  assert.equal(status, 1);
  assert.match(out, /git checkout origin\/main -- lint-baseline.json && pnpm lint:baseline/);
});

test("a PR that raises the baseline by hand is pointed out", () => {
  const patch = (...lines) => [{ filename: "lint-baseline.json", patch: lines.join("\n") }];
  const was = `-  "${ASSERTION} ${A}": 3,`;
  assert.match(
    findings(patch("@@ -1 +1 @@", was, `+  "${ASSERTION} ${A}": 5,`))[0].message,
    /raises the lint baseline for typescript\/no-unsafe-type-assertion by 2/,
  );
  const moved = [`+  "${ASSERTION} ${A}": 1,`, `+  "${ASSERTION} ${B}": 2,`];
  assert.deepEqual(findings(patch("@@ -1 +1,2 @@", was, ...moved)), []);
});
