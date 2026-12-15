import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import test from "node:test";
import { createVitest } from "vitest/node";
import { parse } from "yaml";
import { plan } from "./ci-test-shards.mjs";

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
