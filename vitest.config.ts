import { defineConfig } from "vitest/config";

// One vitest process for the whole monorepo. `pnpm -r --parallel test` used to
// start six independent vitest instances at once, each with its own worker
// pool sized to the machine — on a 4-vCPU CI runner that is ~24 forks fighting
// for 4 cores (the Quality job's Test step grew from ~30s to ~90s as the
// backend + HighScore suites grew). A single root config with `projects`
// shares one pool and one scheduler. Per-package `pnpm test` still works for
// a focused run. CI shards this with scripts/ci-test-shards.mjs (see
// .github/workflows/ci.yml), which globs every `*.test.ts`; a file only runs
// if one of these projects includes it.
export default defineConfig({
  test: {
    projects: [
      "apps/backend/vitest.config.ts",
      "apps/highscore/vitest.config.ts",
      "apps/workshop/vitest.config.ts",
      "packages/*",
      {
        // The repo-root Cloudflare Pages Functions (`functions/`) are not a
        // workspace package, so their tests live in tests/functions/ and import
        // the shipped files directly. tests/e2e/ is Playwright's, not vitest's.
        test: {
          name: "functions",
          environment: "node",
          include: ["tests/functions/**/*.test.ts"],
        },
      },
    ],
  },
});
