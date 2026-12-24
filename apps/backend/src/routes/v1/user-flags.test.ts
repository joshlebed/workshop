// Integration tests for the user-flags surface (`GET/PUT /v1/users/me/flags`)
// — real SQL against in-memory PGlite with the actual drizzle/ migrations
// applied (same harness as games.test.ts), because the acceptance criteria are
// DB behaviors: upsert-in-place and per-user scoping.

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { signSession } from "../../lib/session.js";
import { userFlagKeySchema, userFlagValueSchema } from "../../lib/userFlags.js";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../../db/client.js", () => ({
  getDb: () => testDb,
}));

// Imported after the mock so the router's `getDb` resolves to PGlite.
import { userRoutes } from "./users.js";

const userId = "00000000-0000-4000-8000-000000000011";
const otherUserId = "00000000-0000-4000-8000-000000000012";

function authHeaders(asUser = userId): Record<string, string> {
  return {
    Authorization: `Bearer ${signSession(asUser)}`,
    "Content-Type": "application/json",
  };
}

async function rows<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  const res = await client.query<T>(query, params);
  return res.rows;
}

async function getFlags(asUser = userId): Promise<Record<string, unknown>> {
  const res = await userRoutes.request("/me/flags", { headers: authHeaders(asUser) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { flags: Record<string, unknown> }).flags;
}

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);

  const pglite = new PGlite();
  testDb = drizzle(pglite);
  await migrate(testDb, { migrationsFolder: "./drizzle" });

  await rows(
    `INSERT INTO users (id, email, display_name) VALUES
       ($1, 'flags-tester@example.com', 'Flags Tester'),
       ($2, 'flags-other@example.com', 'Flags Other')`,
    [userId, otherUserId],
  );
}, 60_000);

describe("GET /v1/users/me/flags", () => {
  it("returns an empty map for a user with no flags", async () => {
    expect(await getFlags()).toEqual({});
  });
});

describe("PUT /v1/users/me/flags/:key", () => {
  it("sets a flag, upserts in place on re-write, and scopes reads to the caller", async () => {
    const first = await userRoutes.request("/me/flags/games.share-sheet-announcement", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ value: { dismissedAt: "2026-08-31T00:00:00.000Z" } }),
    });
    expect(first.status).toBe(200);
    expect(await getFlags()).toEqual({
      "games.share-sheet-announcement": { dismissedAt: "2026-08-31T00:00:00.000Z" },
    });

    // Re-write replaces the value — still one row.
    const second = await userRoutes.request("/me/flags/games.share-sheet-announcement", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ value: { completedAt: "2026-08-31T01:00:00.000Z" } }),
    });
    expect(second.status).toBe(200);
    expect(await getFlags()).toEqual({
      "games.share-sheet-announcement": { completedAt: "2026-08-31T01:00:00.000Z" },
    });
    const count = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM user_flags WHERE user_id = $1`,
      [userId],
    );
    expect(count[0]?.n).toBe(1);

    // Another user sees none of it.
    expect(await getFlags(otherUserId)).toEqual({});
  });

  it("rejects an invalid key", async () => {
    const res = await userRoutes.request("/me/flags/Not%20A%20Key!", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ value: {} }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects a missing value and an oversized value", async () => {
    const missing = await userRoutes.request("/me/flags/games.x", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({}),
    });
    expect(missing.status).toBe(400);

    const oversized = await userRoutes.request("/me/flags/games.x", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ value: "x".repeat(3000) }),
    });
    expect(oversized.status).toBe(400);
  });
});

describe("PUT /v1/users/me/flags/push.poke-alerts-invite", () => {
  const key = "push.poke-alerts-invite";
  let seq = 20;

  /** A fresh account per test, so each passes alone and in any order. */
  async function newUser(): Promise<string> {
    seq += 1;
    const id = `00000000-0000-4000-8000-0000000001${seq}`;
    await rows(`INSERT INTO users (id, email, display_name) VALUES ($1, $2, 'Invitee')`, [
      id,
      `invitee-${seq}@example.com`,
    ]);
    return id;
  }
  async function put(asUser: string, value: unknown, flag = key): Promise<unknown> {
    const res = await userRoutes.request(`/me/flags/${flag}`, {
      method: "PUT",
      headers: authHeaders(asUser),
      body: JSON.stringify({ value }),
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { value: unknown }).value;
  }
  const seen = (shown: number) => ({ shown, lastShownAt: "2026-12-24T18:00:00.000Z" });
  const dismissed = (shown: number) => ({
    shown,
    choice: "dismissed",
    at: "2026-12-24T18:00:01.000Z",
  });

  it("keeps an answer when the card's seen write arrives after it", async () => {
    const user = await newUser();
    // The X was quick: the answer is the first write the server sees.
    expect(await put(user, dismissed(1))).toEqual(dismissed(1));
    // The response says what is stored, not what was sent.
    expect(await put(user, seen(1))).toEqual(dismissed(1));
    expect((await getFlags(user))[key]).toEqual(dismissed(1));
  });

  it("stores the two writes in their usual order as before", async () => {
    const user = await newUser();
    expect(await put(user, seen(1))).toEqual(seen(1));
    expect(await put(user, seen(2))).toEqual(seen(2));
    expect(
      await put(user, { shown: 2, choice: "turn_on", at: "2026-12-24T18:05:00.000Z" }),
    ).toEqual({ shown: 2, choice: "turn_on", at: "2026-12-24T18:05:00.000Z" });
  });

  it("keeps an answer and the count against a device that read the flag earlier", async () => {
    const user = await newUser();
    await put(user, seen(1));
    await put(user, seen(2));
    await put(user, dismissed(2));
    // The other device still believed the card had never been seen.
    expect(await put(user, seen(1))).toEqual(dismissed(2));
    expect((await getFlags(user))[key]).toEqual(dismissed(2));
  });

  it("never lowers the seen count", async () => {
    const user = await newUser();
    await put(user, seen(2));
    expect(await put(user, seen(1))).toEqual(seen(2));
    expect(
      await put(user, { shown: 0, choice: "dismissed", at: "2026-12-24T18:09:00.000Z" }),
    ).toEqual({ shown: 2, choice: "dismissed", at: "2026-12-24T18:09:00.000Z" });
  });

  it("holds when both writes are sent at once, in either order", async () => {
    for (const order of ["answer first", "seen first"] as const) {
      const user = await newUser();
      const writes = [put(user, dismissed(1)), put(user, seen(1))];
      await Promise.all(order === "answer first" ? writes : writes.reverse());
      expect((await getFlags(user))[key]).toEqual(dismissed(1));
    }
  });

  it("leaves every other flag a plain replace, and leaves them alone", async () => {
    const user = await newUser();
    const other = "games.play-reminder-prompted";
    await put(user, { choice: "not_now", at: "2026-12-01T00:00:00.000Z", shown: 5 }, other);
    await put(user, dismissed(1));
    await put(user, seen(1));
    // Same shape under another key: the later write wins, as it always has.
    expect(await put(user, { shown: 1 }, other)).toEqual({ shown: 1 });
    expect(await getFlags(user)).toEqual({ [other]: { shown: 1 }, [key]: dismissed(1) });
    const count = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM user_flags WHERE user_id = $1`,
      [user],
    );
    expect(count[0]?.n).toBe(2);
    // And only the caller's row is ever read or written.
    const stranger = await newUser();
    expect(await put(stranger, seen(1))).toEqual(seen(1));
    expect((await getFlags(user))[key]).toEqual(dismissed(1));
  });
});

describe("flag validation schemas", () => {
  it("accepts dot-namespaced lowercase keys and rejects the rest", () => {
    expect(userFlagKeySchema.safeParse("games.share-extension-score").success).toBe(true);
    expect(userFlagKeySchema.safeParse("a").success).toBe(true);
    expect(userFlagKeySchema.safeParse("").success).toBe(false);
    expect(userFlagKeySchema.safeParse(".leading-dot").success).toBe(false);
    expect(userFlagKeySchema.safeParse("Upper.Case").success).toBe(false);
    expect(userFlagKeySchema.safeParse(`k${"x".repeat(64)}`).success).toBe(false);
  });

  it("accepts any small JSON value including null, rejects undefined", () => {
    expect(userFlagValueSchema.safeParse(null).success).toBe(true);
    expect(userFlagValueSchema.safeParse({ a: 1 }).success).toBe(true);
    expect(userFlagValueSchema.safeParse(undefined).success).toBe(false);
  });
});
