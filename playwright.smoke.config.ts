import { defineConfig, devices } from "@playwright/test";

// Browser smoke suite for both web apps. Run it through `pnpm smoke <app>`
// (scripts/smoke.mjs), which makes sure the backend and the app are ready,
// sets the SMOKE_* environment the specs require, and fails the run when any
// expected test is skipped or missing. The full e2e suite keeps
// playwright.config.ts and tests/e2e/.
//
// The web apps derive their API from the page's host, so the ports are the
// dev ports: backend :8787, HighScore :8082, Workshop :8083.

const outputDir = process.env.SMOKE_OUTPUT_DIR ?? "test-results/smoke";

export default defineConfig({
  testDir: "./tests",
  outputDir,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  // Files run side by side on a database this run created: each test mints its
  // own users. A reused backend keeps its real sign-in rate limit, so go one by one.
  workers: process.env.SMOKE_FRESH === "1" ? 2 : 1,
  forbidOnly: true,
  retries: 0,
  reporter: [
    ["list"],
    ["json", { outputFile: process.env.SMOKE_JSON_REPORT ?? `${outputDir}/results.json` }],
  ],
  use: {
    ...devices["Desktop Chrome"],
    // A score's day is the device's local day; pin it so "today" matches UTC.
    timezoneId: "UTC",
    // Only a fresh database is guaranteed to contain synthetic data exclusively.
    trace: process.env.SMOKE_FRESH === "1" ? "retain-on-failure" : "off",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "workshop",
      testMatch: /\/(smoke\/workshop|e2e\/account-switch)\.spec\.ts$/,
      use: { baseURL: "http://localhost:8083" },
    },
    {
      name: "highscore",
      testMatch: /\/smoke\/(highscore|impersonation|score-conflict|score-landing)\.spec\.ts$/,
      use: { baseURL: "http://localhost:8082" },
    },
  ],
});
