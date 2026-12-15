// The dev seed end to end on PGlite with the real migrations: an interrupted
// run resumes without duplicates, a finished seed is a no-op, an account with
// its own lists is never touched, and the configured dev sign-in lands on the
// seeded, non-admin synthetic identity.

import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let testDb: ReturnType<typeof drizzle>;
vi.mock("../db/client.js", () => ({ getDb: () => testDb }));

import { buildApp } from "../app.js";
import { lists, users } from "../db/schema.js";
import { resetConfigForTesting } from "./config.js";
import { SeedInterrupted, seedDevData } from "./devSeed.js";

const IDENTITY = { email: "preview@workshop.local", displayName: "Jordan" };
type SeedDb = Parameters<typeof seedDevData>[0];
const db = () => testDb as unknown as SeedDb;

async function counts() {
  const rows = await testDb.execute(sql`
    SELECT
      (SELECT count(*) FROM lists)::int AS lists,
      (SELECT count(*) FROM items)::int AS items,
      (SELECT count(*) FROM activity_events)::int AS events,
      (SELECT count(*) FROM list_members)::int AS members,
      (SELECT count(*) FROM friendships)::int AS friendships,
      (SELECT count(*) FROM game_scores)::int AS scores,
      (SELECT count(*) FROM users)::int AS users`);
  return rows.rows[0];
}

async function listNames(email: string) {
  const rows = await testDb
    .select({ name: lists.name })
    .from(lists)
    .innerJoin(users, eq(users.id, lists.ownerId))
    .where(eq(users.email, email));
  return rows.map((r) => r.name).sort();
}

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);
  process.env.DEV_AUTH_ENABLED = "1";
  process.env.DEV_AUTH_EMAIL = IDENTITY.email;
  process.env.DEV_AUTH_DISPLAY_NAME = IDENTITY.displayName;
  resetConfigForTesting();
  testDb = drizzle(new PGlite());
  await migrate(testDb, { migrationsFolder: "./drizzle" });
});

afterAll(() => {
  delete process.env.DEV_AUTH_ENABLED;
  delete process.env.DEV_AUTH_EMAIL;
  delete process.env.DEV_AUTH_DISPLAY_NAME;
  resetConfigForTesting();
});

describe("dev seed", () => {
  it("resumes after an interruption and is a no-op once complete", async () => {
    await expect(seedDevData(db(), IDENTITY, { failAfterLists: 1 })).rejects.toBeInstanceOf(
      SeedInterrupted,
    );
    expect(await listNames(IDENTITY.email)).toEqual(["Movie Night"]);

    const resumed = await seedDevData(db(), IDENTITY);
    expect(resumed).toMatchObject({ status: "seeded" });
    if (resumed.status !== "seeded") throw new Error("unreachable");
    expect(resumed.insertedLists).not.toContain("Movie Night");
    const names = await listNames(IDENTITY.email);
    expect(names).toHaveLength(7);
    expect(new Set(names).size).toBe(7);
    const complete = await counts();
    expect(complete?.friendships).toBeGreaterThan(0);
    expect(complete?.scores).toBeGreaterThan(0);

    expect(await seedDevData(db(), IDENTITY)).toEqual({ status: "seeded", insertedLists: [] });
    expect(await counts()).toEqual(complete);
  });

  it("never writes to an account that owns lists of its own", async () => {
    const [owner] = await testDb
      .insert(users)
      .values({ email: "owner@real.test", displayName: "Owner" })
      .returning();
    await testDb.insert(lists).values({
      name: "Real list",
      emoji: "📝",
      color: "sand",
      ownerId: owner?.id ?? "",
      itemKind: "link",
      modules: [],
      shareSlug: "real-list-slug",
    });
    const before = await counts();
    expect(await seedDevData(db(), { email: "owner@real.test", displayName: "Owner" })).toEqual({
      status: "skipped",
      reason: "account-has-own-lists",
    });
    expect(await counts()).toEqual(before);
  });

  it("signs the configured dev identity in as the seeded non-admin user", async () => {
    const app = buildApp();
    const post = (body: unknown) =>
      app.request("/v1/auth/dev", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    expect((await post({})).status).toBe(400);
    const res = await post({ identity: "configured" });
    expect(res.status).toBe(200);
    const auth = (await res.json()) as {
      token: string;
      user: { email: string; displayName: string; isAdmin: boolean };
    };
    expect(auth.user).toMatchObject({ ...IDENTITY, isAdmin: false });

    const home = await app.request("/v1/lists", {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    expect(home.status).toBe(200);
    expect(JSON.stringify(await home.json())).toContain("Movie Night");

    const admin = await app.request("/v1/admin/analytics", {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    expect(admin.status).toBe(403);

    // An explicit email still wins, as the e2e specs' scratch users need.
    const scratch = await post({ email: "scratch@workshop.local" });
    expect(((await scratch.json()) as { user: { email: string } }).user.email).toBe(
      "scratch@workshop.local",
    );
  });
});
