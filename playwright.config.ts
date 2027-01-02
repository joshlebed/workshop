import { defineConfig, devices } from "@playwright/test";

// The full browser suite for Workshop.dev and HighScore. Run it with `pnpm e2e`
// (scripts/smoke.mjs --e2e), which uses the services already running, starts
// any that are missing, and sets HIGHSCORE_E2E_URL for the HighScore specs.
// .github/workflows/e2e-nightly.yml runs it every night on synthetic data.
//
// The sandbox DB is a copy of production, so specs never use the real owner
// account the web app auto-signs-in as: each mints scratch users, makes
// `zz-ux-scratch-e2e-*` lists and deletes them afterwards. See
// tests/e2e/helpers.ts (also for the per-test auth rate-limit lane).

const WEB_PORT = Number(process.env.WORKSHOP_E2E_WEB_PORT ?? 8083);

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  outputDir: process.env.SMOKE_OUTPUT_DIR ?? "test-results/e2e",
  reporter: [
    ["list"],
    ...(process.env.SMOKE_JSON_REPORT
      ? ([["json", { outputFile: process.env.SMOKE_JSON_REPORT }]] as const)
      : []),
  ],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
