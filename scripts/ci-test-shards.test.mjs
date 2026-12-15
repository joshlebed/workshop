import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import test from "node:test";
import { createVitest } from "vitest/node";
import { parse } from "yaml";
import { measuredWeights, plan } from "./ci-test-shards.mjs";

const jobs = parse(readFileSync(".github/workflows/ci.yml", "utf8")).jobs;
const matrix = jobs.test.strategy.matrix.shard;
const planner = "scripts/ci-test-shards.mjs";

test("every Vitest project and file runs once with the real matrix and CLI filters", async () => {
  const ctx = await createVitest({ watch: false });
  try {
    const expected = await ctx.globTestSpecifications();
    const actual = [];
    const shards = plan(matrix.length);
    for (const index of matrix) {
      const files = shards[index - 1].files;
      const selected = await ctx.globTestSpecifications(files);
      // Vitest uses substring filters. Fail on orphan paths and unintended extra matches.
      assert.deepEqual(
        selected.map((s) => relative(process.cwd(), s.moduleId)).sort(),
        [...files].sort(),
      );
      actual.push(...selected);
    }
    const pairs = (specs) => specs.map((s) => `${s.project.name}:${s.moduleId}`).sort();
    assert.deepEqual(pairs(actual), pairs(expected));
  } finally {
    await ctx.close();
  }
});

test("missing or stale weights never change membership", () => {
  const paths = ["a", "b", "c"];
  const shards = plan(2, paths, { b: 10, removed: 99 });
  assert.deepEqual(shards.flatMap((shard) => shard.files).sort(), paths);
  assert.throws(() => plan(2, ["only"]), /nonempty/);
  assert.throws(() => plan(1, []), /nonempty/);
});

test("invalid shard numbers exit nonzero without printing filters", () => {
  for (const args of [
    ["11", "10"],
    ["0", "1"],
    ["1.1", "2"],
    ["1", "2.1"],
    ["1", "Infinity"],
  ]) {
    const result = spawnSync(process.execPath, [planner, ...args], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid shard/);
    assert.equal(result.stdout, "");
  }
});

test("a failed or empty planner stops the workflow before Vitest", () => {
  const script = jobs.test.steps.find((s) => s.name === "Test").run;
  for (const status of [0, 1]) {
    const result = spawnSync(
      "bash",
      [
        "-c",
        `node() { return ${status}; }
      pnpm() { echo invoked; }
      ${script}`,
      ],
      { env: { SHARD: "1", SHARD_COUNT: "1" }, encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stdout, /invoked/);
  }
});

test("Quality rejects a failed or cancelled shard", () => {
  const script = jobs.quality.steps[0].run;
  for (const TEST of ["failure", "cancelled"]) {
    const env = { LINT: "success", INFRA_LINT: "skipped", TYPECHECK: "success", TEST };
    assert.throws(() => execFileSync("bash", ["-c", script], { env }), /Command failed/);
  }
});

test("regeneration requires one completed result per current file", () => {
  const a = { file: "a", state: "passed", duration: 19.8 };
  const b = { file: "b", state: "skipped", duration: 0 };
  const measure = (results) => measuredWeights(["a", "b"], results);
  assert.deepEqual(measure([b, a]), { a: 20, b: 1 });
  assert.throws(() => measure([a]), /current suite/);
  assert.throws(() => measure([a, b, { ...b, file: "removed" }]), /current suite/);
  assert.throws(() => measure([a, a]), /Duplicate/);
  assert.throws(() => measure([a, { ...b, state: "failed" }]), /Invalid/);
  assert.throws(() => measure([a, { ...b, duration: NaN }]), /Invalid/);
});

test("unmeasured database suites get a boot allowance", () => {
  const [db] = plan(1, ["apps/backend/src/jobs/requestRollups.test.ts"], {});
  const [ordinary] = plan(1, ["packages/shared/src/auth.test.ts"], {});
  assert(db.w > ordinary.w);
});
