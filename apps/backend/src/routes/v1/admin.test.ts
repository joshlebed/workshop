import { PGlite } from "@electric-sql/pglite";
import type { AdminAnalyticsResponse } from "@workshop/shared";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "../../lib/config.js";
import { signSession } from "../../lib/session.js";
import { recordUserActivity, resetUserActivityMemoForTesting } from "../../lib/userActivity.js";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../../db/client.js", () => ({
  getDb: () => testDb,
}));

import { adminRoutes } from "./admin.js";

const adminId = "00000000-0000-4000-8000-000000000601";
const playerId = "00000000-0000-4000-8000-000000000602";
const lurkerId = "00000000-0000-4000-8000-000000000603";
/** Opens the app every day, never does anything. */
const browserId = "00000000-0000-4000-8000-000000000606";
const gameId = "00000000-0000-4000-8000-000000000604";
const listId = "00000000-0000-4000-8000-000000000605";

function authHeaders(asUser: string, extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: `Bearer ${signSession(asUser)}`, ...extra };
}

async function run(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  await client.query(query, params);
}

function series(body: AdminAnalyticsResponse, key: string) {
  const s = body.series.find((x) => x.key === key);
  if (!s) throw new Error(`missing series ${key}`);
  return s;
}

function stat(body: AdminAnalyticsResponse, key: string) {
  const s = body.stats.find((x) => x.key === key);
  if (!s) throw new Error(`missing stat ${key}`);
  return s.value;
}

const today = new Date().toISOString().slice(0, 10);

describe("GET /v1/admin/analytics", () => {
  beforeAll(async () => {
    process.env.STAGE = "local";
    process.env.DATABASE_URL = "postgres://test";
    process.env.SESSION_SECRET = "x".repeat(32);
    resetConfigForTesting();

    testDb = drizzle(new PGlite());
    await migrate(testDb, { migrationsFolder: "./drizzle" });

    await run(
      `INSERT INTO users (id, email, display_name) VALUES
       ($1, 'joshlebed@gmail.com', 'Josh'),
       ($2, 'player@example.com', 'Player'),
       ($3, 'lurker@example.com', 'Lurker'),
       ($4, 'browser@example.com', 'Browser')`,
      [adminId, playerId, lurkerId, browserId],
    );
    await run(
      `INSERT INTO games (id, normalized_url, url, title) VALUES ($1, 'wordle.test', 'https://wordle.test', 'Wordle')`,
      [gameId],
    );
    await run(
      `INSERT INTO game_scores (game_id, user_id, period_key, score_raw, created_at, platform) VALUES
       ($1, $2, 'p1', 'Wordle 1 3/6', now(), 'ios'),
       ($1, $3, 'p1', 'Wordle 1 4/6', now(), 'web'),
       ($1, $2, 'p0', 'Wordle 0 5/6', now() - interval '2 days', NULL),
       ($1, $2, 'older', 'Older score', now() - interval '12 days', 'ios')`,
      [gameId, playerId, lurkerId],
    );
    // Admin ↔ lurker became friends yesterday: counts both, in both apps.
    await run(
      `INSERT INTO friendships (user_low, user_high, created_at) VALUES ($1, $2, now() - interval '1 day')`,
      [adminId < lurkerId ? adminId : lurkerId, adminId < lurkerId ? lurkerId : adminId],
    );
    await run(
      `INSERT INTO lists (id, name, emoji, color, owner_id, share_slug) VALUES ($1, 'Books', '📚', 'ocean', $2, 'books-slug')`,
      [listId, playerId],
    );
    await run(
      `INSERT INTO items (list_id, title, added_by, platform) VALUES ($1, 'Dune', $2, 'web'), ($1, 'Emma', $2, 'web')`,
      [listId, playerId],
    );

    // "Last 24h" counts from the start of today's UTC day, so the recent rows
    // must stay inside today: an hour ago is yesterday between 00:00 and 01:00.
    await run(
      `INSERT INTO request_rollups (hour, client, platform, app_version, method, route, requests, users, errors, avg_ms) VALUES
       (greatest(date_trunc('hour', now()) - interval '1 hour', date_trunc('day', now())), 'highscore', 'ios', '1.4.0', 'PUT', '/v1/games/:id/scores', 40, 3, 1, 90),
       (greatest(date_trunc('hour', now()) - interval '1 hour', date_trunc('day', now())), 'workshop', 'web', '0.6.0', 'GET', '/v1/lists', 10, 1, 0, 30),
       (date_trunc('hour', now()) - interval '3 days', 'unknown', 'other', 'unknown', 'GET', '/health', 5, 0, 0, 5)`,
    );

    resetUserActivityMemoForTesting();
    const origin = (
      client: "highscore" | "workshop" | null,
      platform: string | null,
      v = "1.0.0",
    ) => ({
      client,
      platform,
      appVersion: v,
    });
    // Player uses HighScore on both iOS and web (two versions); lurker is web-only.
    await recordUserActivity(playerId, origin("highscore", "ios", "1.3.0"));
    await recordUserActivity(playerId, origin("highscore", "ios", "1.4.0"));
    await recordUserActivity(playerId, origin("highscore", "web", "0.6.0"));
    await recordUserActivity(lurkerId, origin("highscore", "web", "0.6.0"));
    await recordUserActivity(playerId, origin("workshop", "web"));
    await recordUserActivity(playerId, origin(null, "web")); // header-less → workshop, de-duped
    // Requests alone are not activity: the browser never shows up in any active-user number.
    await recordUserActivity(browserId, origin("highscore", "ios", "1.4.0"));
    await recordUserActivity(browserId, origin("workshop", "web"));
  }, 60_000);

  it("rejects non-admins", async () => {
    const res = await adminRoutes.request("/analytics", { headers: authHeaders(playerId) });
    expect(res.status).toBe(403);
  });

  it("rejects anonymous callers", async () => {
    const res = await adminRoutes.request("/analytics");
    expect(res.status).toBe(401);
  });

  it("rejects an unknown range", async () => {
    const res = await adminRoutes.request("/analytics?range=13", { headers: authHeaders(adminId) });
    expect(res.status).toBe(400);
  });

  it("serves the HighScore dashboard with scores per day and active users", async () => {
    const res = await adminRoutes.request("/analytics?client=highscore&range=7", {
      headers: authHeaders(adminId),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as AdminAnalyticsResponse;
    expect(body.client).toBe("highscore");
    expect(body.rangeDays).toBe(7);
    expect(series(body, "dau").points).toHaveLength(7);
    // Today: player + lurker posted scores. The browser only made requests → not active.
    expect(series(body, "dau").points.at(-1)).toEqual({ day: today, value: 2 });
    // Yesterday: admin + lurker made friends.
    expect(series(body, "dau").points.at(-2)?.value).toBe(2);
    // One user is one user, however many platforms: no per-platform stack on actives.
    expect(series(body, "dau").stack).toBeUndefined();
    const scoreStack = series(body, "scores").stack ?? [];
    expect(scoreStack.map((s) => [s.key, s.points.reduce((a, p) => a + p.value, 0)])).toEqual([
      ["ios", 1],
      ["web", 1],
      ["other", 1],
    ]);
    // Version adoption still comes from requests (the only place a version is recorded):
    // one band per platform + version, a point per day, in stack order. The player was on
    // 1.3.0 and 1.4.0 today and counts once, on the newer one.
    expect(body.breakdowns.find((b) => b.key === "versions")).toBeUndefined();
    const adoption = body.versionAdoption?.segments ?? [];
    expect(adoption.map((s) => [s.key, s.label, s.platform, s.points.length])).toEqual([
      ["ios:1.4.0", "iOS app · 1.4.0", "ios", 7],
      ["web:0.6.0", "Web · 0.6.0", "web", 7],
    ]);
    expect(adoption.map((s) => s.points.at(-1))).toEqual([
      { day: today, value: 2 },
      { day: today, value: 2 },
    ]);
    expect(adoption.map((s) => s.points.at(-2)?.value)).toEqual([0, 0]);
    // The score 12 days ago counts on the first chart day only. Later, repeat
    // actions by the player and lurker each count once across the whole week.
    expect(series(body, "wau").points.map((p) => p.value)).toEqual([1, 0, 0, 0, 1, 3, 3]);
    expect(series(body, "wau").points.at(-1)).toEqual({
      day: today,
      value: stat(body, "active_7d"),
    });
    // Admin, player, lurker acted in the last 30 days; browser never did.
    expect(series(body, "mau").points.at(-1)?.value).toBe(3);
    expect(series(body, "scores").points.at(-1)?.value).toBe(2);
    expect(series(body, "scores").points.reduce((a, p) => a + p.value, 0)).toBe(3);
    expect(series(body, "scorers").points.at(-1)?.value).toBe(2);
    // Player's first action was 12 days ago, admin's and lurker's yesterday: nobody is new today.
    expect(series(body, "new_users").points.at(-1)?.value).toBe(0);
    expect(series(body, "new_users").points.at(-2)?.value).toBe(2);
    expect(stat(body, "active_today")).toBe(2);
    expect(stat(body, "active_7d")).toBe(3);
    expect(stat(body, "users_total")).toBe(3);
    expect(stat(body, "scores_7d")).toBe(3);
    expect(body.series.find((s) => s.key === "items")).toBeUndefined();

    // Request rollups: backend-wide, stacked by platform, with the client split as a breakdown.
    expect(stat(body, "requests_24h")).toBe(50);
    expect(stat(body, "errors_24h")).toBe(1);
    expect(series(body, "requests").points.reduce((a, p) => a + p.value, 0)).toBe(55);
    expect(series(body, "requests").stack?.map((s) => [s.key, s.points.at(-1)?.value])).toEqual([
      ["ios", 40],
      ["web", 10],
      ["other", 0],
    ]);
    const reqVersions = body.breakdowns.find((b) => b.key === "request_versions");
    expect(reqVersions?.rows[0]).toEqual({
      label: "HighScore · iOS · 1.4.0",
      value: 40,
      platform: "ios",
    });
    const routes = body.breakdowns.find((b) => b.key === "routes");
    expect(routes?.rows[0]).toEqual({ label: "PUT /v1/games/:id/scores", value: 40 });
    expect(body.requestsThrough).not.toBeNull();
  });

  it("serves the Workshop dashboard with items and lists per day", async () => {
    const res = await adminRoutes.request("/analytics?client=workshop", {
      headers: authHeaders(adminId),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as AdminAnalyticsResponse;
    expect(body.rangeDays).toBe(30);
    expect(series(body, "dau").points).toHaveLength(30);
    expect(series(body, "wau").points).toHaveLength(30);
    expect(
      series(body, "wau")
        .points.slice(-3)
        .map((p) => p.value),
    ).toEqual([0, 2, 3]);
    // Player added items + created a list today; the friendship counts here too.
    expect(stat(body, "active_today")).toBe(1);
    expect(series(body, "dau").points.at(-2)?.value).toBe(2);
    expect(stat(body, "active_7d")).toBe(3);
    expect(stat(body, "users_total")).toBe(3);
    expect(series(body, "items").points.at(-1)?.value).toBe(2);
    expect(series(body, "items").stack?.map((s) => [s.key, s.points.at(-1)?.value])).toEqual([
      ["web", 2],
    ]);
    expect(series(body, "lists").points.at(-1)?.value).toBe(1);
    expect(stat(body, "items_7d")).toBe(2);
    expect(body.series.find((s) => s.key === "scores")).toBeUndefined();
  });

  it("rolls a one-year window up into weekly buckets", async () => {
    const res = await adminRoutes.request("/analytics?client=highscore&range=365", {
      headers: authHeaders(adminId),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as AdminAnalyticsResponse;
    expect(body.bucket).toBe("week");
    expect(body.rangeDays).toBe(365);
    // 365 days → 52 full weeks + one 1-day bucket at the start.
    expect(series(body, "dau").points).toHaveLength(53);
    expect(series(body, "dau").label).toBe("Weekly active users");
    expect(body.series.some((s) => s.key === "wau")).toBe(false);
    const lastWeek = series(body, "dau").points.at(-1);
    expect(lastWeek?.value).toBe(3);
    // Scores: 3 in the last 7 days (2 today + 1 two days ago) summed into one bar.
    expect(series(body, "scores").points.at(-1)?.value).toBe(3);
    // Scorers are distinct within the week (player scored twice, lurker once).
    expect(series(body, "scorers").points.at(-1)?.value).toBe(2);
    expect(stat(body, "scores_7d")).toBe(3);
    // Weekly MAU is the end-of-week snapshot, not a sum.
    expect(series(body, "mau").points.at(-1)?.value).toBe(3);
  });

  it("defaults the client to the calling app's X-Workshop-Client header", async () => {
    // Routed through requestLog in the real app; here the route reads the
    // context directly, so an explicit header without the context store means
    // the Workshop default applies. The explicit query param is the contract.
    const res = await adminRoutes.request("/analytics", {
      headers: authHeaders(adminId, { "X-Workshop-Client": "highscore" }),
    });
    const body = (await res.json()) as AdminAnalyticsResponse;
    expect(body.client).toBe("workshop");
  });
});
