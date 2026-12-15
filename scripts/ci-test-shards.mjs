#!/usr/bin/env node
// Duration-balanced test sharding for CI.
//
// `vitest --shard=K/N` splits the file list by *count*, so one shard inherits
// the 9s QuickJS parity file plus a run of PGlite-backed route tests while
// another gets forty 20ms pure-function files. This assigns files to N shards
// greedily by weight (longest-processing-time first) and prints the files for
// shard K, one per line, for Vitest.
//
// Run --regen on four cores when possible (Linux: taskset -c 0-3).
// It runs the whole suite with four workers. Weights only affect order.
//
//   node scripts/ci-test-shards.mjs <K> <N>        # list files for shard K of N
//   node scripts/ci-test-shards.mjs --plan <N>     # show every shard + its weight
//   node scripts/ci-test-shards.mjs --regen        # run Vitest and refresh test-weights.json
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const weightsPath = join(root, "scripts/test-weights.json");
// A new database suite includes a PGlite boot and migrations (~3s).
function estimate(file) {
  if (!file.startsWith("apps/backend/")) return 300;
  const source = readFileSync(join(root, file), "utf8");
  return /\b(?:new PGlite|createTestDb)\s*\(/.test(source) ? 3000 : 300;
}

// Plain readdir rather than fs.globSync (still experimental).
function testFiles(dir = "") {
  const out = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".") || entry.name === "dist")
      continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...testFiles(rel));
    else if (entry.name.endsWith(".test.ts")) out.push(rel);
  }
  return out.sort();
}

function loadWeights() {
  try {
    return JSON.parse(readFileSync(weightsPath, "utf8"));
  } catch {
    return {};
  }
}

export function plan(n, paths = testFiles(), weights = loadWeights()) {
  if (!Number.isSafeInteger(n) || n < 1 || n > paths.length)
    throw new Error(`Expected 1 to ${paths.length} nonempty shards, got ${n}`);
  const files = paths.map((f) => ({ f, w: weights[f] ?? estimate(f) }));
  files.sort((a, b) => b.w - a.w || a.f.localeCompare(b.f));
  const shards = Array.from({ length: n }, () => ({ files: [], w: 0 }));
  for (const file of files) {
    const target = shards.reduce((min, s) => (s.w < min.w ? s : min), shards[0]);
    target.files.push(file.f);
    target.w += file.w;
  }
  if (shards.some((shard) => !shard.files.length)) throw new Error("Empty shard");
  return shards;
}

// Read diagnostics directly from this run. Vitest's persistent cache also
// contains results of previous runs and can mix partial and full runs.
export function measuredWeights(files, modules) {
  const weights = new Map();
  for (const { file, state, duration } of modules) {
    if (weights.has(file)) throw new Error(`Duplicate timing for ${file}`);
    if (!["passed", "skipped"].includes(state) || !Number.isFinite(duration) || duration < 0)
      throw new Error(`Invalid result for ${file}: ${state}, ${duration}ms`);
    weights.set(file, Math.max(1, Math.round(duration)));
  }
  assert.deepEqual(
    [...weights.keys()].sort(),
    files,
    "Timings must cover exactly the current suite",
  );
  return Object.fromEntries(files.map((file) => [file, weights.get(file)]));
}

async function regenerate() {
  const { createVitest } = await import("vitest/node");
  const ctx = await createVitest({
    root,
    watch: false,
    cache: false,
    fsModuleCache: false,
    maxWorkers: 4,
  });
  try {
    const { testModules, unhandledErrors } = await ctx.start();
    if (process.exitCode || unhandledErrors.length)
      throw new Error("Vitest failed, keeping previous weights");
    const weights = measuredWeights(
      testFiles(),
      testModules.map((mod) => ({
        file: relative(root, mod.moduleId),
        state: mod.state(),
        duration: mod.diagnostic().duration,
      })),
    );
    writeFileSync(weightsPath, `${JSON.stringify(weights, null, 2)}\n`);
    console.log(`Wrote ${testModules.length} fresh weights`);
  } finally {
    await ctx.close();
  }
}

async function main(args) {
  if (args[0] === "--regen") {
    await regenerate();
  } else if (args[0] === "--plan") {
    const n = Number(args[1]);
    plan(n).forEach((s, i) => {
      console.log(`shard ${i + 1}/${n}: ${s.w}ms, ${s.files.length} files`);
    });
  } else {
    const k = Number(args[0]);
    const n = Number(args[1]);
    if (!Number.isSafeInteger(k) || !Number.isSafeInteger(n) || k < 1 || k > n) {
      throw new Error(`Invalid shard ${k}/${n}. Expected integers 1 <= K <= N`);
    }
    console.log(plan(n)[k - 1].files.join("\n"));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
