import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const workflow = parse(
  readFileSync(new URL("../.github/workflows/deploy-backend.yml", import.meta.url), "utf8"),
);

test("a backend deploy is never cancelled by a later push", () => {
  assert.equal(workflow.concurrency["cancel-in-progress"], false);
  for (const job of Object.values(workflow.jobs)) assert.equal(job.concurrency, undefined);
});

test("every backend deploy migrates before it uploads code", () => {
  assert.deepEqual(Object.keys(workflow.jobs), ["deploy"]);
  const { deploy } = workflow.jobs;
  assert.equal(deploy.if, undefined);
  const index = (command) => {
    const found = deploy.steps.flatMap((step, i) => (step.run?.includes(command) ? [i] : []));
    assert.equal(found.length, 1, `expected one step running ${command}`);
    return found[0];
  };
  const migrate = index("db:migrate");
  const upload = index("aws lambda update-function-code");
  assert.ok(migrate < upload);
  // No condition may skip the migration, hide its failure or upload after one.
  for (const step of [deploy.steps[migrate], deploy.steps[upload]]) {
    assert.equal(step.if, undefined);
    assert.equal(step["continue-on-error"], undefined);
  }
});
