import { createRequire } from "node:module";
import { join } from "node:path";
import {
  type BrowserContext,
  test as base,
  expect,
  type Page,
  type TestInfo,
} from "@playwright/test";

import { api, mintScratchUser as mint, type ScratchUser, seedSession } from "../e2e/helpers";

export { api, expect, type ScratchUser };

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. Run the smoke suite through \`pnpm smoke <app>\`.`);
  }
  return value;
}

export async function mintScratchUser(name: string, client: "workshop" | "highscore") {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return mint(slug, { client, displayName: `Smoke ${name}` });
}

/** Delete scratch accounts; reports every failure after trying them all. */
export async function deleteScratchUsers(users: ScratchUser[]): Promise<void> {
  const failures: string[] = [];
  for (const user of users) {
    await api(user, "DELETE", "/v1/users/me").catch((error: unknown) => {
      failures.push(`${user.email}: ${String(error)}`);
    });
  }
  if (failures.length) throw new Error(`scratch cleanup failed:\n${failures.join("\n")}`);
}

export async function signIn(target: Page | BrowserContext, user: ScratchUser) {
  await seedSession(target, user.token);
}

/** Run one SQL query against the database the backend under test uses. */
export async function sql<T extends Record<string, unknown>>(
  query: string,
  params: string[] = [],
): Promise<T[]> {
  // `postgres` is the backend's driver; resolve it from there (the runner
  // starts Playwright at the repository root).
  const require = createRequire(join(process.cwd(), "apps/backend/package.json"));
  const postgres = require("postgres") as typeof import("postgres");
  const db = postgres(required("SMOKE_DATABASE_URL"), { max: 1, onnotice: () => {} });
  try {
    return [...(await db.unsafe<T[]>(query, params))];
  } finally {
    await db.end({ timeout: 5 });
  }
}

/**
 * Fail loudly when the database the suite reads is not the one the running
 * backend writes (e.g. a reused backend started with another DATABASE_URL).
 */
export async function assertSameDatabase(user: ScratchUser): Promise<void> {
  const rows = await sql<{ n: number }>("select count(*)::int as n from users where id = $1", [
    user.user.id,
  ]);
  expect(
    rows[0]?.n,
    "SMOKE_DATABASE_URL must be the running backend's database (scratch user not found there)",
  ).toBe(1);
}

/** Save a named screenshot next to the test's results (kept as evidence). */
export async function snap(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: false });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/**
 * The backend allows 30 `/v1/auth/*` requests a minute per caller address, and
 * every test here signs in and loads pages from this one machine. Start each
 * test with its own allowance, or a longer suite turns into 429s. Only in the
 * database this run created: a reused one is somebody's development data.
 */
async function resetAuthRateLimit(): Promise<void> {
  if (process.env.SMOKE_FRESH !== "1") return;
  await sql("delete from rate_limits where bucket_key = any(array[$1, $2])", [
    "v1.auth:127.0.0.1",
    "v1.auth:::1",
  ]);
}

/**
 * `test` that fails on any uncaught exception in any page of the test's
 * browser contexts: a smoke run is red when the app throws, even if the
 * assertions happened to pass.
 */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ context }, use) => {
      await resetAuthRateLimit();
      const errors: string[] = [];
      context.on("page", (page) => page.on("pageerror", (e) => errors.push(e.message)));
      await use(errors);
      expect(errors, "uncaught page errors").toEqual([]);
    },
    { auto: true },
  ],
});

/** A second signed-in browser context that reports page errors too. */
export async function newSignedInContext(
  browser: import("@playwright/test").Browser,
  user: ScratchUser,
  pageErrors: string[],
): Promise<BrowserContext> {
  const context = await browser.newContext();
  context.on("page", (page) => page.on("pageerror", (e) => pageErrors.push(e.message)));
  await signIn(context, user);
  return context;
}
