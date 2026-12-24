// Who `GET /v1/me/pokes-notice` says yes to: real SQL against in-memory PGlite
// with the actual migrations, because the audience is a rule over three
// tables (activity days, push devices, the dismissal flag).

import { PGlite } from "@electric-sql/pglite";
import { USER_FLAG_KEYS } from "@workshop/shared/constants";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "../../lib/config.js";
import { POKES_NOTICE_CUTOFF_DAY } from "../../lib/pokesNotice.js";
import { signSession } from "../../lib/session.js";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../../db/client.js", () => ({
  getDb: () => testDb,
}));

// Imported after the DB mock so auth and route queries use PGlite.
import { meRoutes } from "./me.js";
import { userRoutes } from "./users.js";

const id = (n: number) => `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`;
const admin = id(99);
let nextUser = 0;

async function rows<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  const result = await client.query<T>(query, params);
  return result.rows;
}

interface Day {
  day: string;
  client?: string;
  platform?: string;
  appVersion?: string;
}

/** A fresh account with exactly these activity days. */
async function account(days: Day[]): Promise<string> {
  nextUser += 1;
  const userId = id(nextUser);
  await rows(`INSERT INTO users (id, email, display_name) VALUES ($1, $2, 'Player')`, [
    userId,
    `notice-${nextUser}@example.com`,
  ]);
  for (const d of days) {
    await rows(
      `INSERT INTO user_activity_days (user_id, client, platform, app_version, day)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, d.client ?? "highscore", d.platform ?? "ios", d.appVersion ?? "1.4.1", d.day],
    );
  }
  return userId;
}

function headers(userId: string, impersonatorUserId?: string): Record<string, string> {
  return {
    Authorization: `Bearer ${signSession(userId, impersonatorUserId ? { impersonatorUserId } : {})}`,
    "Content-Type": "application/json",
  };
}

async function shown(userId: string, impersonatorUserId?: string): Promise<boolean> {
  const res = await meRoutes.request("/pokes-notice", {
    headers: headers(userId, impersonatorUserId),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { show: unknown };
  expect(Object.keys(body)).toEqual(["show"]);
  return body.show === true;
}

async function registerDevice(userId: string, name: string): Promise<void> {
  await rows(
    `INSERT INTO push_tokens (user_id, expo_push_token, platform, timezone)
     VALUES ($1, $2, 'ios', 'America/Los_Angeles')`,
    [userId, `sandbox:${name}`],
  );
}

async function dismiss(userId: string): Promise<void> {
  const res = await userRoutes.request(`/me/flags/${USER_FLAG_KEYS.pokesNotice}`, {
    method: "PUT",
    headers: headers(userId),
    body: JSON.stringify({ value: { dismissedAt: "2026-12-24T18:00:00.000Z" } }),
  });
  expect(res.status).toBe(200);
}

const BEFORE = "2026-12-23";

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);
  resetConfigForTesting();

  const pglite = new PGlite();
  testDb = drizzle(pglite);
  await migrate(testDb, { migrationsFolder: "./drizzle" });
  await rows(
    `INSERT INTO users (id, email, display_name) VALUES ($1, 'admin@example.com', 'Admin')`,
    [admin],
  );
}, 60_000);

describe("GET /v1/me/pokes-notice", () => {
  it("needs a session", async () => {
    const res = await meRoutes.request("/pokes-notice");
    expect(res.status).toBe(401);
  });

  it("the cutoff is a fixed day, not a moving window", () => {
    expect(POKES_NOTICE_CUTOFF_DAY).toBe("2026-12-24");
  });

  it("shows for an account on HighScore for iOS before the cutoff with no push device", async () => {
    expect(await shown(await account([{ day: BEFORE }]))).toBe(true);
    // However long ago, on whatever binary, and whatever it has done since.
    expect(await shown(await account([{ day: "2026-10-29", appVersion: "1.0.1" }]))).toBe(true);
    expect(
      await shown(
        await account([
          { day: "2026-11-02", appVersion: "unknown" },
          { day: "2027-03-01", platform: "web" },
        ]),
      ),
    ).toBe(true);
  });

  it("never shows for an account whose first HighScore iOS day is the cutoff day or later", async () => {
    expect(await shown(await account([]))).toBe(false);
    expect(await shown(await account([{ day: POKES_NOTICE_CUTOFF_DAY }]))).toBe(false);
    expect(await shown(await account([{ day: "2026-12-25" }, { day: "2027-06-01" }]))).toBe(false);
  });

  it("does not count Workshop, the website or an unnamed platform", async () => {
    const elsewhere = await account([
      { day: BEFORE, client: "workshop" },
      { day: BEFORE, platform: "web" },
      { day: BEFORE, platform: "unknown" },
      { day: BEFORE, platform: "android" },
      // An old Workshop account that opens HighScore for iOS for the first time now.
      { day: POKES_NOTICE_CUTOFF_DAY },
    ]);
    expect(await shown(elsewhere)).toBe(false);
  });

  it("hides while any push device is registered on the account", async () => {
    const userId = await account([{ day: BEFORE }]);
    await registerDevice(userId, "phone");
    expect(await shown(userId)).toBe(false);
    // Another account's device says nothing about this one.
    const other = await account([{ day: BEFORE }]);
    expect(await shown(other)).toBe(true);
    await rows(`DELETE FROM push_tokens WHERE user_id = $1`, [userId]);
    expect(await shown(userId)).toBe(true);
  });

  it("stays hidden for the account once dismissed, and only for that account", async () => {
    const userId = await account([{ day: BEFORE }]);
    const other = await account([{ day: BEFORE }]);
    expect(await shown(userId)).toBe(true);
    await dismiss(userId);
    expect(await shown(userId)).toBe(false);
    expect(await shown(userId)).toBe(false);
    expect(await shown(other)).toBe(true);
    // The dismissal is one ordinary flag; the others are untouched.
    const flags = await rows<{ key: string }>(`SELECT key FROM user_flags WHERE user_id = $1`, [
      userId,
    ]);
    expect(flags.map((f) => f.key)).toEqual([USER_FLAG_KEYS.pokesNotice]);
  });

  it("is never shown to an admin looking at the account", async () => {
    const userId = await account([{ day: BEFORE }]);
    expect(await shown(userId, admin)).toBe(false);
    expect(await shown(userId)).toBe(true);
  });

  it("answers from one statement", async () => {
    const userId = await account([{ day: BEFORE }]);
    const execute = vi.spyOn(testDb, "execute");
    expect(await shown(userId)).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    execute.mockRestore();
  });
});
