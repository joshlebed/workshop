// Integration tests for the Games surface (G1a acceptance). Unlike the other
// route suites (schema-only — see views.test.ts), these run the real SQL
// against an in-memory PGlite Postgres with the actual drizzle/ migrations
// applied, because the acceptance criteria are DB behaviors: URL-variant
// dedup, idempotent score upsert, and /move reordering.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { CATALOG_GAME_DEFINITIONS } from "@workshop/shared/gameRegistry";
import type { GameStandingsEntry, MyGame } from "@workshop/shared/games";
import { normalizeGameUrl } from "@workshop/shared/games";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authHeaders } from "../../test/authHeaders.js";
import { holdToGameContracts } from "../../test/contract.js";
import { createTestDb, type TestDb } from "../../test/createTestDb.js";

let testDb: TestDb;

vi.mock("../../db/client.js", () => ({
  getDb: () => testDb.db,
}));

// The add-game path enriches brand-new catalog rows via the link-preview
// pipeline (network). Default to rejecting so tests exercise the fallback
// (hostname title + Google favicon); individual tests override the resolved
// value to assert preview-derived metadata.
const resolveLinkPreviewMock = vi.fn<
  (url: URL) => Promise<{ title: string | null; favicon: string }>
>(() => Promise.reject(new Error("network disabled in tests")));
vi.mock("./link-preview.js", () => ({
  resolveLinkPreview: (url: URL) => resolveLinkPreviewMock(url),
}));

// Imported after the mock so the router's `getDb` resolves to PGlite.
import { gameRoutes } from "./games.js";

holdToGameContracts(gameRoutes);

const userId = "00000000-0000-4000-8000-000000000001";
const otherUserId = "00000000-0000-4000-8000-000000000002";
// Seeded with an ADMIN_EMAILS address so isAdminUser() is true — used to
// exercise the admin-only re-teach gate on PUT /:id/score-spec.
const adminUserId = "00000000-0000-4000-8000-0000000000ad";
// Dedicated users for the score-provenance tests, so their score writes and
// auto-added My Games rows can't perturb the exact-count assertions elsewhere.
const sourceUserId = "00000000-0000-4000-8000-0000000000b1";
const legacyUserId = "00000000-0000-4000-8000-0000000000b2";

async function addGame(url: string, asUser = userId) {
  const res = await gameRoutes.request("/", {
    method: "POST",
    headers: authHeaders(asUser),
    body: JSON.stringify({ url }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { game: { id: string }; userGame: { position: number | null } };
}

async function myGames(asUser = userId, period?: string) {
  const res = await gameRoutes.request(`/${period ? `?period=${period}` : ""}`, {
    headers: authHeaders(asUser),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    periodKey: string;
    games: {
      gameId: string;
      position: number | null;
      game: { id: string; title: string; gameKey: string | null };
      standings: {
        periodKey: string;
        viewerHasPlayed: boolean;
        viewerStreak: number;
        entries: {
          userId: string;
          scoreValue: number | null;
          rank: number | null;
          avatarVersion: string | null;
        }[];
      };
    }[];
  };
}

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);

  testDb = await createTestDb();

  await testDb.rows(
    `INSERT INTO users (id, email, display_name) VALUES
       ($1, 'games-tester@example.com', 'Games Tester'),
       ($2, 'other@example.com', 'Other User'),
       ($3, 'joshlebed@gmail.com', 'Admin User'),
       ($4, 'source-tester@example.com', 'Source Tester'),
       ($5, 'legacy-tester@example.com', 'Legacy Tester')`,
    [userId, otherUserId, adminUserId, sourceUserId, legacyUserId],
  );
}, 60_000);

afterAll(() => testDb?.close());

describe("migration seed", () => {
  it("seeds one games row per registry catalog entry, keyed by normalizeGameUrl(canonicalUrl)", async () => {
    const seeded = await testDb.rows<{
      normalized_url: string;
      url: string;
      title: string;
      icon_url: string | null;
      game_key: string;
      score_direction: string;
    }>(
      `SELECT normalized_url, url, title, icon_url, game_key, score_direction FROM games ORDER BY game_key`,
    );
    expect(seeded.length).toBe(CATALOG_GAME_DEFINITIONS.length);
    for (const entry of CATALOG_GAME_DEFINITIONS) {
      const row = seeded.find((r) => r.game_key === entry.key);
      expect(row, `catalog entry ${entry.key} missing from migration seed`).toBeDefined();
      expect(row?.normalized_url).toBe(normalizeGameUrl(entry.canonicalUrl));
      expect(row?.url).toBe(entry.canonicalUrl);
      expect(row?.title).toBe(entry.title);
      expect(row?.score_direction).toBe(entry.scoreDirection);
      // Migration 0028 backfills every seeded row with the s2 favicon fallback.
      expect(row?.icon_url).toMatch(/^https:\/\/www\.google\.com\/s2\/favicons\?domain=/);
    }
  });
});

describe("POST /v1/games — find-or-create by normalized URL", () => {
  it("two URL variants of one game resolve to one games row", async () => {
    const a = await addGame("https://www.dailytens.com/");
    const b = await addGame("http://dailytens.com/?ref=abc123");
    expect(b.game.id).toBe(a.game.id);
    const count = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM games WHERE normalized_url = 'dailytens.com'`,
    );
    expect(count[0]?.n).toBe(1);
    const memberships = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM user_games WHERE user_id = $1 AND game_id = $2`,
      [userId, a.game.id],
    );
    expect(memberships[0]?.n).toBe(1);
  });

  it("a Facebook link-shim URL resolves to the wrapped game, never a shim row", async () => {
    const direct = await addGame("https://www.dailytens.com/");
    const shimmed = await addGame(
      "https://l.facebook.com/l.php?u=https%3A%2F%2Fdailytens.com%2F%3Ffbclid%3Dabc&h=AT0x",
    );
    expect(shimmed.game.id).toBe(direct.game.id);
    const shimRows = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM games WHERE normalized_url LIKE '%facebook.com%'`,
    );
    expect(shimRows[0]?.n).toBe(0);
  });

  it("a known game pasted under a variant path collapses onto the seeded catalog row", async () => {
    const res = await addGame("https://globle-game.com/game?utm_source=share");
    const seeded = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE normalized_url = 'globle-game.com'`,
    );
    expect(res.game.id).toBe(seeded[0]?.id);
  });

  it("an unknown URL gets a hostname title + favicon fallback and dedups on the normalized form", async () => {
    const a = await addGame("https://www.chessle.example.net/play/?day=5");
    const b = await addGame("chessle.example.net/play");
    expect(b.game.id).toBe(a.game.id);
    const row = await testDb.rows<{
      title: string;
      icon_url: string | null;
      game_key: string | null;
      url: string;
    }>(`SELECT title, icon_url, game_key, url FROM games WHERE id = $1`, [a.game.id]);
    expect(row[0]?.title).toBe("chessle.example.net");
    expect(row[0]?.icon_url).toBe(
      "https://www.google.com/s2/favicons?domain=chessle.example.net&sz=128",
    );
    expect(row[0]?.game_key).toBeNull();
    expect(row[0]?.url).toBe("https://chessle.example.net/play");
  });

  it("an unknown URL whose link preview resolves gets the page title + favicon", async () => {
    resolveLinkPreviewMock.mockResolvedValueOnce({
      title: "Squardle — The Daily Word-Square Puzzle Everyone Loves",
      favicon: "https://squardle.example.org/apple-touch-icon.png",
    });
    const added = await addGame("https://squardle.example.org/daily");
    const row = await testDb.rows<{ title: string; icon_url: string | null }>(
      `SELECT title, icon_url FROM games WHERE id = $1`,
      [added.game.id],
    );
    // Long page titles are distilled to the segment before the separator.
    expect(row[0]?.title).toBe("Squardle");
    expect(row[0]?.icon_url).toBe("https://squardle.example.org/apple-touch-icon.png");
  });

  it("adding an existing game never refetches its preview", async () => {
    resolveLinkPreviewMock.mockClear();
    await addGame("https://framed.wtf/", otherUserId);
    expect(resolveLinkPreviewMock).not.toHaveBeenCalled();
  });

  it("rejects an unusable URL", async () => {
    const res = await gameRoutes.request("/", {
      method: "POST",
      headers: authHeaders(userId),
      body: JSON.stringify({ url: "not a url" }),
    });
    expect(res.status).toBe(400);
  });
});

describe("PUT /v1/games/:id/scores", () => {
  it("parses the score via the catalog regex, upserts idempotently, and auto-adds to My Games", async () => {
    const wordle = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'wordle'`,
    );
    const gameId = wordle[0]?.id as string;

    // otherUser has never added Wordle — posting a score must auto-add it.
    const first = await gameRoutes.request(`/${gameId}/scores`, {
      method: "PUT",
      headers: authHeaders(otherUserId),
      body: JSON.stringify({ periodKey: "2026-06-10", scoreRaw: "Wordle 1,449 3/6\n\n⬛⬛🟩🟩🟩" }),
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { score: { scoreValue: number | null } };
    expect(firstBody.score.scoreValue).toBe(3);

    const membership = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM user_games WHERE user_id = $1 AND game_id = $2`,
      [otherUserId, gameId],
    );
    expect(membership[0]?.n).toBe(1);

    // Re-post the same day → updates in place, still one row.
    const second = await gameRoutes.request(`/${gameId}/scores`, {
      method: "PUT",
      headers: authHeaders(otherUserId),
      body: JSON.stringify({ periodKey: "2026-06-10", scoreRaw: "Wordle 1,449 5/6" }),
    });
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { score: { scoreValue: number | null } };
    expect(secondBody.score.scoreValue).toBe(5);

    const scoreRows = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM game_scores
       WHERE game_id = $1 AND user_id = $2 AND period_key = '2026-06-10'`,
      [gameId, otherUserId],
    );
    expect(scoreRows[0]?.n).toBe(1);
  });

  it("counts marker emoji for count: catalog entries (Daily Tens)", async () => {
    const dailytens = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'dailytens'`,
    );
    const res = await gameRoutes.request(`/${dailytens[0]?.id}/scores`, {
      method: "PUT",
      headers: authHeaders(userId),
      body: JSON.stringify({
        periodKey: "2026-06-10",
        scoreRaw: "Daily Tens\n🏆🏆❌🏆🏆\n🏆❌🏆🏆❌\nhttps://dailytens.com/?ref=junk99",
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { score: { scoreValue: number | null } };
    expect(body.score.scoreValue).toBe(7);
  });

  it("404s for a game that doesn't exist", async () => {
    const res = await gameRoutes.request("/00000000-0000-4000-8000-0000000000ff/scores", {
      method: "PUT",
      headers: authHeaders(userId),
      body: JSON.stringify({ periodKey: "2026-06-10", scoreRaw: "x 1" }),
    });
    expect(res.status).toBe(404);
  });

  it("stores the entry source and records the first share-extension score as a durable user flag", async () => {
    const wordle = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'wordle'`,
    );
    const gameId = wordle[0]?.id as string;

    const shared = await gameRoutes.request(`/${gameId}/scores`, {
      method: "PUT",
      headers: authHeaders(sourceUserId),
      body: JSON.stringify({
        periodKey: "2026-06-11",
        scoreRaw: "Wordle 1,450 4/6",
        entrySource: "share_extension",
      }),
    });
    expect(shared.status).toBe(200);

    const scoreRow = await testDb.rows<{ entry_source: string | null }>(
      `SELECT entry_source FROM game_scores
       WHERE game_id = $1 AND user_id = $2 AND period_key = '2026-06-11'`,
      [gameId, sourceUserId],
    );
    expect(scoreRow[0]?.entry_source).toBe("share_extension");

    const flag = await testDb.rows<{ value: { firstAt?: string } }>(
      `SELECT value FROM user_flags WHERE user_id = $1 AND key = 'games.share-extension-score'`,
      [sourceUserId],
    );
    const firstAt = flag[0]?.value?.firstAt;
    expect(typeof firstAt).toBe("string");

    // A later paste re-post updates the row's entry source (latest write wins) but
    // never moves the adoption marker's firstAt.
    const pasted = await gameRoutes.request(`/${gameId}/scores`, {
      method: "PUT",
      headers: authHeaders(sourceUserId),
      body: JSON.stringify({
        periodKey: "2026-06-11",
        scoreRaw: "Wordle 1,450 5/6",
        entrySource: "paste",
      }),
    });
    expect(pasted.status).toBe(200);
    const after = await testDb.rows<{ entry_source: string | null }>(
      `SELECT entry_source FROM game_scores
       WHERE game_id = $1 AND user_id = $2 AND period_key = '2026-06-11'`,
      [gameId, sourceUserId],
    );
    expect(after[0]?.entry_source).toBe("paste");
    const flagAfter = await testDb.rows<{ value: { firstAt?: string } }>(
      `SELECT value FROM user_flags WHERE user_id = $1 AND key = 'games.share-extension-score'`,
      [sourceUserId],
    );
    expect(flagAfter[0]?.value?.firstAt).toBe(firstAt);

    // The legacy write path records the same first-score milestones.
    const milestones = await testDb.rows<{ key: string; context: { by_self?: boolean } }>(
      `SELECT key, context FROM user_milestones
       WHERE user_id = $1 AND key IN ('first_score', 'first_share_extension_score')
       ORDER BY key`,
      [sourceUserId],
    );
    expect(milestones.map((m) => m.key)).toEqual(["first_score", "first_share_extension_score"]);
    expect(milestones[0]?.context.by_self).toBe(true);
  });

  it("rejects an unknown entry source", async () => {
    const wordle = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'wordle'`,
    );
    const res = await gameRoutes.request(`/${wordle[0]?.id}/scores`, {
      method: "PUT",
      headers: authHeaders(userId),
      body: JSON.stringify({
        periodKey: "2026-06-12",
        scoreRaw: "Wordle 1,451 3/6",
        entrySource: "carrier_pigeon",
      }),
    });
    expect(res.status).toBe(400);
  });

  it("a legacy body without entrySource leaves the column NULL and writes no flag", async () => {
    const wordle = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'wordle'`,
    );
    const gameId = wordle[0]?.id as string;
    const res = await gameRoutes.request(`/${gameId}/scores`, {
      method: "PUT",
      headers: authHeaders(legacyUserId),
      body: JSON.stringify({ periodKey: "2026-06-11", scoreRaw: "Wordle 1,450 2/6" }),
    });
    expect(res.status).toBe(200);
    const scoreRow = await testDb.rows<{ entry_source: string | null }>(
      `SELECT entry_source FROM game_scores
       WHERE game_id = $1 AND user_id = $2 AND period_key = '2026-06-11'`,
      [gameId, legacyUserId],
    );
    expect(scoreRow[0]?.entry_source).toBeNull();
    const flag = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM user_flags WHERE user_id = $1`,
      [legacyUserId],
    );
    expect(flag[0]?.n).toBe(0);
  });
});

describe("DELETE /v1/games/:id/scores/:periodKey — clear your score for a day", () => {
  // A dedicated game so posting scores (which auto-adds to My Games) doesn't
  // pollute another suite's membership assumptions (e.g. the /move 404 test).
  let gameId: string;
  beforeAll(async () => {
    const { game } = await addGame("https://clear-score-test.example.com");
    gameId = game.id;
  });

  async function postScore(periodKey: string, asUser = userId) {
    const res = await gameRoutes.request(`/${gameId}/scores`, {
      method: "PUT",
      headers: authHeaders(asUser),
      body: JSON.stringify({ periodKey, scoreRaw: "got it in 3" }),
    });
    expect(res.status).toBe(200);
  }
  function clearScore(periodKey: string, asUser = userId) {
    return gameRoutes.request(`/${gameId}/scores/${periodKey}`, {
      method: "DELETE",
      headers: authHeaders(asUser),
    });
  }
  async function scoreCount(periodKey: string, uid: string) {
    const r = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM game_scores
       WHERE game_id = $1 AND user_id = $2 AND period_key = $3`,
      [gameId, uid, periodKey],
    );
    return r[0]?.n ?? 0;
  }

  it("clears the caller's own score for that day", async () => {
    await postScore("2026-05-01");
    expect(await scoreCount("2026-05-01", userId)).toBe(1);
    const res = await clearScore("2026-05-01");
    expect(res.status).toBe(200);
    expect(await scoreCount("2026-05-01", userId)).toBe(0);
    // The day's standings as they stand after the clear, for the board to show at once.
    expect(await res.json()).toMatchObject({
      ok: true,
      standings: { periodKey: "2026-05-01", entries: [], viewerHasPlayed: false },
    });
  });

  it("is idempotent: clearing an absent score still succeeds", async () => {
    expect((await clearScore("2030-01-01")).status).toBe(200);
  });

  it("only clears the caller's score, never another user's same-day row", async () => {
    await postScore("2026-05-02", userId);
    await postScore("2026-05-02", otherUserId);
    expect((await clearScore("2026-05-02", userId)).status).toBe(200);
    expect(await scoreCount("2026-05-02", userId)).toBe(0);
    expect(await scoreCount("2026-05-02", otherUserId)).toBe(1);
  });

  it("cascades reactions on the cleared score away", async () => {
    await postScore("2026-05-03", userId);
    await testDb.rows(
      `INSERT INTO game_score_reactions (game_id, period_key, score_user_id, reactor_user_id, emoji)
       VALUES ($1, '2026-05-03', $2, $3, '🔥')`,
      [gameId, userId, otherUserId],
    );
    expect((await clearScore("2026-05-03")).status).toBe(200);
    const reacts = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM game_score_reactions
       WHERE game_id = $1 AND period_key = '2026-05-03'`,
      [gameId],
    );
    expect(reacts[0]?.n).toBe(0);
  });
});

describe("GET /v1/games — ordered list + standings block per game", () => {
  it("stamps each entry with the player's avatarVersion (null without a picture)", async () => {
    const myVersion = async () => {
      const body = await myGames(userId, "2026-06-10");
      const mine = body.games.flatMap((g) => g.standings.entries).find((e) => e.userId === userId);
      expect(mine).toBeDefined();
      return mine?.avatarVersion;
    };
    expect(await myVersion()).toBeNull();

    await testDb.rows(
      `UPDATE users SET avatar_key = 'avatars/u/aaaaaaaaaaaaaaaa.png' WHERE id = $1`,
      [userId],
    );
    const v1 = await myVersion();
    expect(v1).toMatch(/^[0-9a-f]{8}$/);
    // Same picture → same version; a different picture → a different one.
    expect(await myVersion()).toBe(v1);
    await testDb.rows(
      `UPDATE users SET avatar_key = 'avatars/u/bbbbbbbbbbbbbbbb.png' WHERE id = $1`,
      [userId],
    );
    const v2 = await myVersion();
    expect(v2).toMatch(/^[0-9a-f]{8}$/);
    expect(v2).not.toBe(v1);

    await testDb.rows(`UPDATE users SET avatar_key = NULL WHERE id = $1`, [userId]);
  });

  it("returns my games in position order with a per-game standings block", async () => {
    const body = await myGames(userId, "2026-06-10");
    expect(body.periodKey).toBe("2026-06-10");
    expect(body.games.length).toBeGreaterThanOrEqual(3);
    // Position order is ascending.
    const positions = body.games.map((g) => g.position);
    const sorted = [...positions].sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
    expect(positions).toEqual(sorted);

    // The Daily Tens score posted above shows up as a ranked standings entry.
    const dailytens = body.games.find((g) => g.game.gameKey === "dailytens");
    expect(dailytens).toBeDefined();
    expect(dailytens?.standings.periodKey).toBe("2026-06-10");
    expect(dailytens?.standings.viewerHasPlayed).toBe(true);
    expect(dailytens?.standings.entries).toEqual([
      expect.objectContaining({ userId, scoreValue: 7, rank: 1, avatarVersion: null }),
    ]);

    // Standings are self-only: otherUser's Wordle score is not visible to me.
    const visible = body.games.flatMap((g) => g.standings.entries.map((e) => e.userId));
    expect(visible).not.toContain(otherUserId);

    // An unplayed game has an empty block and no play flag.
    const unplayed = body.games.find((g) => g.game.gameKey === null);
    expect(unplayed?.standings.entries).toEqual([]);
    expect(unplayed?.standings.viewerHasPlayed).toBe(false);
  });

  it("an empty selection returns an empty list", async () => {
    const fresh = "00000000-0000-4000-8000-000000000003";
    await testDb.rows(`INSERT INTO users (id, email) VALUES ($1, 'fresh@example.com')`, [fresh]);
    const body = await myGames(fresh);
    expect(body.games).toEqual([]);
  });

  it("keeps user_games.position order after backfill instead of recalculating by play count", async () => {
    const reordered = "00000000-0000-4000-8000-000000000004";
    await testDb.rows(`INSERT INTO users (id, email) VALUES ($1, 'reordered@example.com')`, [
      reordered,
    ]);

    const catalog = await testDb.rows<{ id: string; game_key: string }>(
      `SELECT id, game_key
       FROM games
       WHERE game_key IN ('wordle', 'globle', 'maptap')`,
    );
    const gameIds = new Map(catalog.map((g) => [g.game_key, g.id]));
    const wordleId = gameIds.get("wordle");
    const globleId = gameIds.get("globle");
    const maptapId = gameIds.get("maptap");
    expect({ wordleId, globleId, maptapId }).toEqual({
      wordleId: expect.any(String),
      globleId: expect.any(String),
      maptapId: expect.any(String),
    });
    const wordle = wordleId as string;
    const globle = globleId as string;
    const maptap = maptapId as string;

    await testDb.rows(
      `INSERT INTO game_scores (game_id, user_id, period_key, score_value, score_raw, created_at, updated_at)
       VALUES
       ($1, $4, '2026-06-08', 3, 'Wordle 1,447 3/6', '2026-06-08T12:00:00Z', '2026-06-08T12:00:00Z'),
       ($1, $4, '2026-06-09', 4, 'Wordle 1,448 4/6', '2026-06-09T12:00:00Z', '2026-06-09T12:00:00Z'),
       ($1, $4, '2026-06-10', 5, 'Wordle 1,449 5/6', '2026-06-10T12:00:00Z', '2026-06-10T12:00:00Z'),
       ($2, $4, '2026-06-09', 4, '⬜🟨🟩 = 4', '2026-06-09T12:05:00Z', '2026-06-09T12:05:00Z'),
       ($2, $4, '2026-06-10', 5, '⬜🟨🟩 = 5', '2026-06-10T12:05:00Z', '2026-06-10T12:05:00Z'),
       ($3, $4, '2026-06-10', 770, 'Final score: 770', '2026-06-10T12:10:00Z', '2026-06-10T12:10:00Z')`,
      [wordle, globle, maptap, reordered],
    );

    // Simulate a user reorder after the play-count backfill. Play count would
    // put Wordle first, but stored positions put MapTap first.
    await testDb.rows(
      `INSERT INTO user_games (user_id, game_id, position, added_at)
       VALUES
       ($1, $2, 1024, '2026-06-10T12:10:00Z'),
       ($1, $3, 2048, '2026-06-09T12:05:00Z'),
       ($1, $4, 3072, '2026-06-08T12:00:00Z')`,
      [reordered, maptap, globle, wordle],
    );

    const before = await myGames(reordered, "2026-06-10");
    expect(before.games.map((g) => g.game.gameKey)).toEqual(["maptap", "globle", "wordle"]);

    const postMoreWordle = await gameRoutes.request(`/${wordle}/scores`, {
      method: "PUT",
      headers: authHeaders(reordered),
      body: JSON.stringify({
        periodKey: "2026-06-11",
        scoreRaw: "Wordle 1,450 2/6",
      }),
    });
    expect(postMoreWordle.status).toBe(200);

    const after = await myGames(reordered, "2026-06-11");
    expect(after.games.map((g) => g.game.gameKey)).toEqual(["maptap", "globle", "wordle"]);
  });
});

describe("GET /v1/games — viewer streak (consecutive-day plays)", () => {
  const streakUser = "00000000-0000-4000-8000-000000000020";

  // Fresh user + two games seeded with explicit period keys so the streak is
  // asserted relative to a `?period=` anchor, not the real wall-clock today.
  let wordleId: string;
  let globleId: string;

  beforeAll(async () => {
    await testDb.rows(
      `INSERT INTO users (id, email, display_name) VALUES ($1, 'streak@example.com', 'Streak')`,
      [streakUser],
    );
    const catalog = await testDb.rows<{ id: string; game_key: string }>(
      `SELECT id, game_key FROM games WHERE game_key IN ('wordle', 'globle')`,
    );
    wordleId = catalog.find((g) => g.game_key === "wordle")?.id as string;
    globleId = catalog.find((g) => g.game_key === "globle")?.id as string;
    expect({ wordleId, globleId }).toEqual({
      wordleId: expect.any(String),
      globleId: expect.any(String),
    });

    await testDb.rows(
      `INSERT INTO user_games (user_id, game_id, position, added_at) VALUES
         ($1, $2, 1024, '2026-03-01T00:00:00Z'),
         ($1, $3, 2048, '2026-03-01T00:00:00Z')`,
      [streakUser, wordleId, globleId],
    );
    // Wordle: a 3-day run (03-08..03-10) plus an older island (03-05/03-06)
    // severed by the 03-07 gap. Globle: a single play on 03-10.
    await testDb.rows(
      `INSERT INTO game_scores (game_id, user_id, period_key, score_value, score_raw) VALUES
         ($1, $3, '2026-03-05', 4, 'Wordle 4/6'),
         ($1, $3, '2026-03-06', 3, 'Wordle 3/6'),
         ($1, $3, '2026-03-08', 4, 'Wordle 4/6'),
         ($1, $3, '2026-03-09', 5, 'Wordle 5/6'),
         ($1, $3, '2026-03-10', 3, 'Wordle 3/6'),
         ($2, $3, '2026-03-10', 2, 'Globle 2')`,
      [wordleId, globleId, streakUser],
    );
  });

  async function streakFor(gameId: string, period: string): Promise<number> {
    const body = await myGames(streakUser, period);
    const game = body.games.find((g) => g.gameId === gameId);
    expect(game, `game ${gameId} missing from My Games`).toBeDefined();
    return game?.standings.viewerStreak ?? -1;
  }

  it("counts the run ending today, ignoring an older gap-severed island", async () => {
    expect(await streakFor(wordleId, "2026-03-10")).toBe(3);
  });

  it("stays live (and keeps its full count) when the run reached yesterday but not today", async () => {
    // Anchored on yesterday (03-10) — the "play today to keep your streak" case.
    expect(await streakFor(wordleId, "2026-03-11")).toBe(3);
  });

  it("lapses to 0 once the last play is older than yesterday", async () => {
    expect(await streakFor(wordleId, "2026-03-12")).toBe(0);
  });

  it("reports a lone play as 1 (the UI thresholds the flame at >= 2)", async () => {
    expect(await streakFor(globleId, "2026-03-10")).toBe(1);
  });

  it("is 0 for a game the viewer has never played on the asked-for day", async () => {
    expect(await streakFor(globleId, "2026-03-09")).toBe(0);
  });
});

describe("POST /v1/games/:id/move", () => {
  it("reorders my games and persists across GET", async () => {
    const before = await myGames();
    expect(before.games.length).toBeGreaterThanOrEqual(3);
    const ids = before.games.map((g) => g.gameId);
    const last = ids[ids.length - 1] as string;
    const first = ids[0] as string;

    // Move the last game to the top (just before the current first).
    const res = await gameRoutes.request(`/${last}/move`, {
      method: "POST",
      headers: authHeaders(userId),
      body: JSON.stringify({ afterGameId: first }),
    });
    expect(res.status).toBe(200);

    const after = await myGames();
    expect(after.games[0]?.gameId).toBe(last);
    expect(after.games.map((g) => g.gameId).slice(1)).toEqual(ids.slice(0, -1));
  });

  it("404s when the game isn't in my list", async () => {
    const wordle = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'wordle'`,
    );
    const res = await gameRoutes.request(`/${wordle[0]?.id}/move`, {
      method: "POST",
      headers: authHeaders(userId), // wordle is in otherUser's list, not mine
      body: JSON.stringify({ beforeGameId: null, afterGameId: null }),
    });
    expect(res.status).toBe(404);
  });
});

describe("PUT /v1/games/order — save the whole order", () => {
  const sorter = "00000000-0000-4000-8000-00000000050a";
  const ids: string[] = [];
  async function setOrder(body: unknown, asUser = sorter) {
    return gameRoutes.request("/order", {
      method: "PUT",
      headers: authHeaders(asUser),
      body: JSON.stringify(body),
    });
  }
  const order = async (asUser = sorter) => (await myGames(asUser)).games.map((g) => g.gameId);
  const positions = async () =>
    (
      await testDb.rows<{ position: number | null }>(
        `SELECT position FROM user_games WHERE user_id = $1 ORDER BY position`,
        [sorter],
      )
    ).map((r) => r.position);

  beforeAll(async () => {
    await testDb.rows(
      `INSERT INTO users (id, email, display_name) VALUES ($1, 'sorter@example.com', 'Sorter')`,
      [sorter],
    );
    for (const n of ["one", "two", "three", "four"]) {
      ids.push((await addGame(`https://order-${n}.example.com/`, sorter)).game.id);
    }
  });

  it("rewrites every position with the move route's spacing, and undoes with the earlier list", async () => {
    const [a, b, c, d] = ids as [string, string, string, string];
    const res = await setOrder({ gameIds: [d, b, a, c] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ gameIds: [d, b, a, c] });
    expect(await order()).toEqual([d, b, a, c]);
    expect(await positions()).toEqual([1024, 2048, 3072, 4096]);

    // A single move still finds room between two neighbours.
    const move = await gameRoutes.request(`/${c}/move`, {
      method: "POST",
      headers: authHeaders(sorter),
      body: JSON.stringify({ beforeGameId: d, afterGameId: b }),
    });
    expect(await move.json()).toEqual({ position: 1536, rebalanced: false });

    expect((await setOrder({ gameIds: ids })).status).toBe(200);
    expect(await order()).toEqual(ids);
  });

  it("keeps games the list leaves out after it, in the order they had, placed or not", async () => {
    const [a, b, c, d] = ids as [string, string, string, string];
    await testDb.rows(`UPDATE user_games SET position = NULL WHERE user_id = $1 AND game_id = $2`, [
      sorter,
      b,
    ]);
    expect(await order()).toEqual([a, c, d, b]);
    const res = await setOrder({ gameIds: [d] });
    expect(await res.json()).toEqual({ gameIds: [d, a, c, b] });
    expect(await order()).toEqual([d, a, c, b]);
    expect(await positions()).toEqual([1024, 2048, 3072, 4096]);
    await setOrder({ gameIds: ids });
  });

  it("ignores ids that are not in My Games and repeats, and never adds a game", async () => {
    const [a, b, c, d] = ids as [string, string, string, string];
    const stranger = (await addGame("https://order-stranger.example.com/", otherUserId)).game.id;
    const theirs = await order(otherUserId);
    const res = await setOrder({
      gameIds: [c, stranger, "00000000-0000-4000-8000-00000000dead", a, c, b, d],
    });
    expect(await res.json()).toEqual({ gameIds: [c, a, b, d] });
    expect(await order()).toEqual([c, a, b, d]);
    // Another player's order is untouched.
    expect(await order(otherUserId)).toEqual(theirs);
    await gameRoutes.request(`/${stranger}`, {
      method: "DELETE",
      headers: authHeaders(otherUserId),
    });
  });

  it("rejects an empty or malformed list, and needs a session", async () => {
    for (const body of [{}, { gameIds: [] }, { gameIds: ["nope"] }]) {
      expect((await setOrder(body)).status).toBe(400);
    }
    const anonymous = await gameRoutes.request("/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameIds: ids }),
    });
    expect(anonymous.status).toBe(401);
  });
});

describe("GET /v1/games — the viewer's recent scores and last played day per game", () => {
  const player = "00000000-0000-4000-8000-00000000ac71";
  const friend = "00000000-0000-4000-8000-00000000ac72";

  it("counts the last 30 days including the day asked for, for the viewer only", async () => {
    await testDb.rows(
      `INSERT INTO users (id, email, display_name) VALUES
         ($1, 'activity@example.com', 'Player'), ($2, 'activity-friend@example.com', 'Friend')`,
      [player, friend],
    );
    const busy = (await addGame("https://activity-busy.example.com/", player)).game.id;
    const lapsed = (await addGame("https://activity-lapsed.example.com/", player)).game.id;
    const never = (await addGame("https://activity-never.example.com/", player)).game.id;
    const post = (gameId: string, uid: string, day: string) =>
      testDb.rows(
        `INSERT INTO game_scores (game_id, user_id, period_key, score_raw) VALUES ($1, $2, $3, 'x')`,
        [gameId, uid, day],
      );
    // June 30 reaches back to June 1: May 31 is the first day out of the window.
    for (const day of ["2026-06-30", "2026-06-12", "2026-06-01", "2026-05-31"]) {
      await post(busy, player, day);
    }
    await post(lapsed, player, "2026-02-03");
    await post(never, friend, "2026-06-30");

    const read = async (period: string) =>
      ((await myGames(player, period)).games as unknown as MyGame[]).map((g) => [
        g.gameId,
        g.recentScoreCount,
        g.lastPlayedOn,
      ]);
    expect(await read("2026-06-30")).toEqual([
      [busy, 3, "2026-06-30"],
      [lapsed, 0, "2026-02-03"],
      [never, 0, null],
    ]);
    // Their clock is a day behind the latest score: still their latest, not yet counted.
    expect((await read("2026-06-29"))[0]).toEqual([busy, 3, "2026-06-30"]);
  });
});

describe("GET /v1/games/:id/leaderboard", () => {
  it("returns my ranked entry for the period (self-only)", async () => {
    const dailytens = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'dailytens'`,
    );
    const res = await gameRoutes.request(`/${dailytens[0]?.id}/leaderboard?period=2026-06-10`, {
      headers: authHeaders(userId),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      periodKey: string;
      entries: { userId: string; scoreValue: number | null; rank: number | null }[];
    };
    expect(body.periodKey).toBe("2026-06-10");
    expect(body.entries).toEqual([expect.objectContaining({ userId, scoreValue: 7, rank: 1 })]);
  });

  it("returns empty entries for a period nobody played", async () => {
    const dailytens = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'dailytens'`,
    );
    const res = await gameRoutes.request(`/${dailytens[0]?.id}/leaderboard?period=1999-01-01`, {
      headers: authHeaders(userId),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { entries: unknown[] };
    expect(body.entries).toEqual([]);
  });
});

describe("DELETE /v1/games/:id", () => {
  it("removes only my user_games row — catalog row and scores survive", async () => {
    const dailytens = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'dailytens'`,
    );
    const gameId = dailytens[0]?.id as string;
    const res = await gameRoutes.request(`/${gameId}`, {
      method: "DELETE",
      headers: authHeaders(userId),
    });
    expect(res.status).toBe(200);

    const membership = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM user_games WHERE user_id = $1 AND game_id = $2`,
      [userId, gameId],
    );
    expect(membership[0]?.n).toBe(0);
    const game = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM games WHERE id = $1`,
      [gameId],
    );
    expect(game[0]?.n).toBe(1);
    const scores = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM game_scores WHERE game_id = $1 AND user_id = $2`,
      [gameId, userId],
    );
    expect(scores[0]?.n).toBe(1);
  });
});

describe("POST /v1/games/:id/restore — undo a removal", () => {
  const restorer = "00000000-0000-4000-8000-0000000e57e0";

  async function restore(gameId: string, body: unknown, asUser = restorer) {
    return gameRoutes.request(`/${gameId}/restore`, {
      method: "POST",
      headers: authHeaders(asUser),
      body: JSON.stringify(body),
    });
  }

  beforeAll(async () => {
    await testDb.rows(
      `INSERT INTO users (id, email, display_name) VALUES ($1, 'restorer@example.com', 'Restorer')`,
      [restorer],
    );
    await addGame("https://restore-one.example.com/", restorer);
    await addGame("https://restore-two.example.com/", restorer);
    await addGame("https://restore-three.example.com/", restorer);
  });

  it("puts the game back in its place with its date added, and counts no new milestone", async () => {
    const before = await myGames(restorer);
    const ids = before.games.map((g) => g.gameId);
    const middle = before.games[1] as (typeof before.games)[number];
    const [stored] = await testDb.rows<{ added_at: string }>(
      `UPDATE user_games SET added_at = '2026-03-04T05:06:07.000Z'
       WHERE user_id = $1 AND game_id = $2 RETURNING added_at`,
      [restorer, middle.gameId],
    );
    expect(stored).toBeDefined();
    const milestones = () =>
      testDb.rows<{ key: string; reached_at: string }>(
        `SELECT key, reached_at FROM user_milestones WHERE user_id = $1 ORDER BY key`,
        [restorer],
      );
    const reached = await milestones();

    await gameRoutes.request(`/${middle.gameId}`, {
      method: "DELETE",
      headers: authHeaders(restorer),
    });
    expect((await myGames(restorer)).games.map((g) => g.gameId)).toEqual([ids[0], ids[2]]);

    const res = await restore(middle.gameId, {
      position: middle.position,
      addedAt: "2026-03-04T05:06:07.000Z",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      game: { id: string };
      userGame: { gameId: string; position: number | null; addedAt: string };
    };
    expect(body.game.id).toBe(middle.gameId);
    expect(body.userGame).toEqual({
      gameId: middle.gameId,
      position: middle.position,
      addedAt: "2026-03-04T05:06:07.000Z",
    });
    expect((await myGames(restorer)).games.map((g) => g.gameId)).toEqual(ids);
    expect(await milestones()).toEqual(reached);
  });

  it("leaves a game that is already in My Games as it is", async () => {
    const before = await myGames(restorer);
    const first = before.games[0] as (typeof before.games)[number];
    const res = await restore(first.gameId, { position: 999999, addedAt: "2020-01-01T00:00:00Z" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { userGame: { position: number | null } };
    expect(body.userGame.position).toBe(first.position);
    expect((await myGames(restorer)).games.map((g) => g.gameId)).toEqual(
      before.games.map((g) => g.gameId),
    );
  });

  it("reads a date in the future as now, and an unplaced row stays unplaced", async () => {
    const before = await myGames(restorer);
    const last = before.games[before.games.length - 1] as (typeof before.games)[number];
    await gameRoutes.request(`/${last.gameId}`, {
      method: "DELETE",
      headers: authHeaders(restorer),
    });
    const res = await restore(last.gameId, { position: null, addedAt: "2999-01-01T00:00:00Z" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { userGame: { position: number | null; addedAt: string } };
    expect(body.userGame.position).toBeNull();
    expect(Date.parse(body.userGame.addedAt)).toBeLessThanOrEqual(Date.now());
    expect((await myGames(restorer)).games.map((g) => g.gameId)).toEqual(
      before.games.map((g) => g.gameId),
    );
  });

  it("refuses a game that does not exist and a malformed body", async () => {
    const missing = await restore("00000000-0000-4000-8000-00000000dead", {
      position: 1,
      addedAt: "2026-01-01T00:00:00Z",
    });
    expect(missing.status).toBe(404);
    const [game] = (await myGames(restorer)).games;
    for (const body of [
      {},
      { position: 1.5, addedAt: "2026-01-01T00:00:00Z" },
      { position: 1, addedAt: "yesterday" },
      { position: 2147483648, addedAt: "2026-01-01T00:00:00Z" },
    ]) {
      expect((await restore(game?.gameId as string, body)).status).toBe(400);
    }
  });

  it("only ever touches the caller's own list", async () => {
    const mine = await myGames(restorer);
    const theirs = await myGames(otherUserId);
    const game = mine.games[0] as (typeof mine.games)[number];
    expect(theirs.games.some((g) => g.gameId === game.gameId)).toBe(false);
    await gameRoutes.request(`/${game.gameId}`, {
      method: "DELETE",
      headers: authHeaders(restorer),
    });
    await restore(game.gameId, { position: game.position, addedAt: "2026-01-01T00:00:00Z" });
    expect((await myGames(otherUserId)).games.map((g) => g.gameId)).toEqual(
      theirs.games.map((g) => g.gameId),
    );
  });
});

describe("GET /v1/games/discovery — friend's games + friendGameCount", () => {
  // user_low < user_high so the inserted friendship row is canonical.
  const viewer = "00000000-0000-4000-8000-0000000000d1";
  const friendWithGames = "00000000-0000-4000-8000-0000000000d2";
  const friendNoGames = "00000000-0000-4000-8000-0000000000d3";

  async function discover(asUser: string, friendId: string) {
    const res = await gameRoutes.request(`/discovery?friend=${friendId}`, {
      headers: authHeaders(asUser),
    });
    return res;
  }

  beforeAll(async () => {
    for (const [id, email] of [
      [viewer, "viewer@example.com"],
      [friendWithGames, "fwg@example.com"],
      [friendNoGames, "fng@example.com"],
    ]) {
      await testDb.rows(`INSERT INTO users (id, email) VALUES ($1, $2)`, [id, email]);
    }
    await testDb.rows(`INSERT INTO friendships (user_low, user_high) VALUES ($1, $2), ($1, $3)`, [
      viewer,
      friendWithGames,
      friendNoGames,
    ]);
    // The friend plays two games; the viewer already plays one of them.
    await addGame("https://www.nytimes.com/games/wordle/index.html", friendWithGames);
    await addGame("https://globle-game.com", friendWithGames);
    await addGame("https://www.nytimes.com/games/wordle/index.html", viewer);
  });

  it("reports games the viewer lacks plus the friend's total game count", async () => {
    const res = await discover(viewer, friendWithGames);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      games: { game: { gameKey: string | null } }[];
      friendGameCount?: number;
    };
    // Only Globle is new to the viewer (they already have Wordle)...
    expect(body.games.map((g) => g.game.gameKey)).toEqual(["globle"]);
    // ...but the count reflects the friend's full library, not the filtered list.
    expect(body.friendGameCount).toBe(2);
  });

  it("distinguishes 'all already added' (count > 0) from 'no games' (count 0)", async () => {
    // Viewer adds the friend's remaining game → discovery is now empty, but the
    // friend still has games, so friendGameCount stays > 0 (the bug: the UI
    // must not say "hasn't added any games yet" here).
    await addGame("https://globle-game.com", viewer);
    const caughtUp = await discover(viewer, friendWithGames);
    const caughtUpBody = (await caughtUp.json()) as {
      games: unknown[];
      friendGameCount?: number;
    };
    expect(caughtUpBody.games).toEqual([]);
    expect(caughtUpBody.friendGameCount).toBe(2);

    // A friend with no games at all reports an empty list and a zero count.
    const empty = await discover(viewer, friendNoGames);
    const emptyBody = (await empty.json()) as { games: unknown[]; friendGameCount?: number };
    expect(emptyBody.games).toEqual([]);
    expect(emptyBody.friendGameCount).toBe(0);
  });

  it("omits friendGameCount for the all-friends feed", async () => {
    const res = await gameRoutes.request("/discovery", { headers: authHeaders(viewer) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { friendGameCount?: number };
    expect(body.friendGameCount).toBeUndefined();
  });

  it("404s for a non-friend (can't probe a stranger's games)", async () => {
    const res = await discover(viewer, otherUserId);
    expect(res.status).toBe(404);
  });

  it("lists a single friend's games in that friend's home order, not alphabetically", async () => {
    const orderedFriend = "00000000-0000-4000-8000-0000000000d4";
    const orderedViewer = "00000000-0000-4000-8000-0000000000d0";
    await testDb.rows(`INSERT INTO users (id, email) VALUES ($1, $2), ($3, $4)`, [
      orderedViewer,
      "oviewer@example.com",
      orderedFriend,
      "ofriend@example.com",
    ]);
    await testDb.rows(`INSERT INTO friendships (user_low, user_high) VALUES ($1, $2)`, [
      orderedViewer,
      orderedFriend,
    ]);
    // Added in alphabetical order, then reordered so the home shows Wordle, Globle, Connections.
    await addGame("https://www.nytimes.com/games/connections", orderedFriend);
    await addGame("https://globle-game.com", orderedFriend);
    await addGame("https://www.nytimes.com/games/wordle/index.html", orderedFriend);
    await testDb.rows(
      `UPDATE user_games ug SET position = CASE g.game_key
         WHEN 'wordle' THEN 10 WHEN 'globle' THEN 20 WHEN 'connections' THEN 30 END
       FROM games g WHERE g.id = ug.game_id AND ug.user_id = $1`,
      [orderedFriend],
    );
    const res = await discover(orderedViewer, orderedFriend);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { games: { game: { gameKey: string | null } }[] };
    expect(body.games.map((g) => g.game.gameKey)).toEqual(["wordle", "globle", "connections"]);
  });
});

describe("PUT/DELETE /v1/games/:id/reactions — emoji reactions on a friend's score", () => {
  const viewer = "00000000-0000-4000-8000-0000000000c1";
  const friendA = "00000000-0000-4000-8000-0000000000c2";
  const stranger = "00000000-0000-4000-8000-0000000000c3";
  const mutual = "00000000-0000-4000-8000-0000000000c4"; // friend of both viewer + friendA
  const outsider = "00000000-0000-4000-8000-0000000000c5"; // friend of friendA only
  const period = "2026-06-15";
  let globleId: string;

  async function friend(a: string, b: string) {
    const [low, high] = a < b ? [a, b] : [b, a];
    await testDb.rows(
      `INSERT INTO friendships (user_low, user_high) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [low, high],
    );
  }
  function react(asUser: string, scoreUserId: string, emoji: string, p = period) {
    return gameRoutes.request(`/${globleId}/reactions/${p}/${scoreUserId}`, {
      method: "PUT",
      headers: authHeaders(asUser),
      body: JSON.stringify({ emoji }),
    });
  }
  function unreact(asUser: string, scoreUserId: string, p = period) {
    return gameRoutes.request(`/${globleId}/reactions/${p}/${scoreUserId}`, {
      method: "DELETE",
      headers: authHeaders(asUser),
    });
  }
  async function leaderboardEntry(asUser: string, scoreUserId: string) {
    const res = await gameRoutes.request(`/${globleId}/leaderboard?period=${period}`, {
      headers: authHeaders(asUser),
    });
    const body = (await res.json()) as { entries: GameStandingsEntry[] };
    return body.entries.find((e) => e.userId === scoreUserId);
  }

  beforeAll(async () => {
    for (const [id, email] of [
      [viewer, "rx-viewer@example.com"],
      [friendA, "rx-frienda@example.com"],
      [stranger, "rx-stranger@example.com"],
      [mutual, "rx-mutual@example.com"],
      [outsider, "rx-outsider@example.com"],
    ]) {
      await testDb.rows(`INSERT INTO users (id, email) VALUES ($1, $2)`, [id, email]);
    }
    await friend(viewer, friendA);
    await friend(viewer, mutual);
    await friend(friendA, mutual);
    await friend(friendA, outsider); // NOT a friend of viewer

    const globle = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'globle'`,
    );
    globleId = globle[0]?.id as string;
    await testDb.rows(
      `INSERT INTO game_scores (game_id, user_id, period_key, score_value, score_raw)
       VALUES ($1, $2, $5, 3, 'viewer'), ($1, $3, $5, 4, 'friendA'), ($1, $4, $5, 5, 'stranger')`,
      [globleId, viewer, friendA, stranger, period],
    );
  });

  it("lets a friend react and echoes the score's reactions back", async () => {
    const res = await react(viewer, friendA, "👍");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { reactions: GameStandingsEntry["reactions"] };
    expect(body.reactions).toEqual([
      expect.objectContaining({ emoji: "👍", count: 1, viewerReacted: true }),
    ]);
    expect(body.reactions[0]?.reactors).toEqual([expect.objectContaining({ userId: viewer })]);
  });

  it("replaces the reactor's prior emoji (tapback: one per reactor)", async () => {
    const res = await react(viewer, friendA, "🔥");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { reactions: GameStandingsEntry["reactions"] };
    expect(body.reactions).toEqual([
      expect.objectContaining({ emoji: "🔥", count: 1, viewerReacted: true }),
    ]);
    const dbRows = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM game_score_reactions
       WHERE game_id = $1 AND period_key = $2 AND score_user_id = $3 AND reactor_user_id = $4`,
      [globleId, period, friendA, viewer],
    );
    expect(dbRows[0]?.n).toBe(1);
  });

  it("rejects reacting to your own score", async () => {
    const res = await react(viewer, viewer, "👍");
    expect(res.status).toBe(400);
  });

  it("404s reacting to a non-friend's score (can't probe a stranger)", async () => {
    const res = await react(viewer, stranger, "👍");
    expect(res.status).toBe(404);
    const leaked = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM game_score_reactions WHERE score_user_id = $1`,
      [stranger],
    );
    expect(leaked[0]?.n).toBe(0);
  });

  it("404s reacting when the friend has no score that day", async () => {
    const res = await react(viewer, friendA, "👍", "2026-06-16");
    expect(res.status).toBe(404);
  });

  it("rejects a non-emoji reaction body", async () => {
    const res = await react(viewer, friendA, "lol");
    expect(res.status).toBe(400);
  });

  it("aggregates by emoji and hides reactors outside the viewer's friend graph", async () => {
    await react(mutual, friendA, "🔥"); // mutual friend — visible, same emoji as viewer
    const outsiderRes = await react(outsider, friendA, "😮"); // friendA's friend, not viewer's
    expect(outsiderRes.status).toBe(200);

    const entry = await leaderboardEntry(viewer, friendA);
    expect(entry?.reactions).toEqual([
      expect.objectContaining({ emoji: "🔥", count: 2, viewerReacted: true }),
    ]);
    const reactorIds = entry?.reactions[0]?.reactors.map((r) => r.userId) ?? [];
    expect(new Set(reactorIds)).toEqual(new Set([viewer, mutual]));
    // The outsider's 😮 exists in the DB but never reaches the viewer.
    const all = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM game_score_reactions WHERE score_user_id = $1 AND emoji = '😮'`,
      [friendA],
    );
    expect(all[0]?.n).toBe(1);

    // The outsider, however, DOES see their own 😮 on friendA's score.
    const outsiderView = await leaderboardEntry(outsider, friendA);
    const outsiderEmojis = outsiderView?.reactions.map((r) => r.emoji) ?? [];
    expect(outsiderEmojis).toContain("😮");
  });

  it("shows a friend's reaction on the viewer's own score (viewerReacted false)", async () => {
    await react(friendA, viewer, "🎉");
    const myEntry = await leaderboardEntry(viewer, viewer);
    expect(myEntry?.reactions).toEqual([
      expect.objectContaining({ emoji: "🎉", count: 1, viewerReacted: false }),
    ]);
  });

  it("clears only the caller's reaction on DELETE", async () => {
    const res = await unreact(viewer, friendA);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { reactions: GameStandingsEntry["reactions"] };
    // The mutual friend's 🔥 stays; the viewer's is gone.
    expect(body.reactions).toEqual([
      expect.objectContaining({ emoji: "🔥", count: 1, viewerReacted: false }),
    ]);
    const mine = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM game_score_reactions
       WHERE score_user_id = $1 AND reactor_user_id = $2`,
      [friendA, viewer],
    );
    expect(mine[0]?.n).toBe(0);
  });
});

describe("GET /v1/games/discovery?includeOwned — full ranked friend feed", () => {
  // user_low < user_high keeps each inserted friendship row canonical.
  const v = "00000000-0000-4000-8000-0000000000e1";
  const f1 = "00000000-0000-4000-8000-0000000000e2";
  const f2 = "00000000-0000-4000-8000-0000000000e3";
  // Arbitrary unknown hosts → fresh catalog rows that can't collide with the
  // registry-game fixtures above (same global row when added by several users).
  const alphaUrl = "https://e2e-disc-alpha.example.com";
  const betaUrl = "https://e2e-disc-beta.example.com";
  let alphaId = "";
  let betaId = "";

  beforeAll(async () => {
    for (const [id, email] of [
      [v, "disc-v@example.com"],
      [f1, "disc-f1@example.com"],
      [f2, "disc-f2@example.com"],
    ]) {
      await testDb.rows(`INSERT INTO users (id, email) VALUES ($1, $2)`, [id, email]);
    }
    await testDb.rows(`INSERT INTO friendships (user_low, user_high) VALUES ($1, $2), ($1, $3)`, [
      v,
      f1,
      f2,
    ]);
    // f1 plays alpha + beta; f2 plays alpha; the viewer already owns alpha.
    alphaId = (await addGame(alphaUrl, f1)).game.id;
    betaId = (await addGame(betaUrl, f1)).game.id;
    await addGame(alphaUrl, f2);
    await addGame(alphaUrl, v);
  });

  it("keeps owned games, tags inMyGames, and sorts owned after addable", async () => {
    const res = await gameRoutes.request("/discovery?includeOwned=1", {
      headers: authHeaders(v),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      games: { game: { id: string }; friends: unknown[]; inMyGames: boolean }[];
    };
    // beta (1 friend, addable) sorts above alpha (2 friends, already owned) —
    // owned games sink to the bottom regardless of popularity.
    expect(
      body.games.map((g) => ({
        id: g.game.id,
        friends: g.friends.length,
        inMyGames: g.inMyGames,
      })),
    ).toEqual([
      { id: betaId, friends: 1, inMyGames: false },
      { id: alphaId, friends: 2, inMyGames: true },
    ]);
  });

  it("accepts includeOwned=true as well as =1", async () => {
    const res = await gameRoutes.request("/discovery?includeOwned=true", {
      headers: authHeaders(v),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { games: { game: { id: string } }[] };
    expect(body.games.map((g) => g.game.id)).toEqual([betaId, alphaId]);
  });

  it("default feed (no includeOwned) still drops owned games, inMyGames false", async () => {
    const res = await gameRoutes.request("/discovery", { headers: authHeaders(v) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      games: { game: { id: string }; inMyGames: boolean }[];
    };
    // alpha is owned → filtered out; only beta remains, untagged.
    expect(body.games.map((g) => g.game.id)).toEqual([betaId]);
    expect(body.games[0]?.inMyGames).toBe(false);
  });
});

describe("GET /v1/games/catalog — the official catalog with platform-wide counts", () => {
  const v = "00000000-0000-4000-8000-0000000000a1";
  const friend = "00000000-0000-4000-8000-0000000000a2";
  const stranger = "00000000-0000-4000-8000-0000000000a3";
  const unlistedUrl = "https://e2e-catalog-unlisted.example.com";
  let unlistedId = "";

  type CatalogRow = {
    game: { id: string; gameKey: string | null; title: string };
    playerCount: number;
    inMyGames: boolean;
  };

  async function catalog(asUser = v): Promise<CatalogRow[]> {
    const res = await gameRoutes.request("/catalog", { headers: authHeaders(asUser) });
    expect(res.status).toBe(200);
    return ((await res.json()) as { games: CatalogRow[] }).games;
  }

  beforeAll(async () => {
    for (const [id, email, name] of [
      [v, "cat-v@example.com", "Viewer"],
      [friend, "cat-f@example.com", "Friend"],
      [stranger, "cat-s@example.com", "Stranger"],
    ]) {
      await testDb.rows(`INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)`, [
        id,
        email,
        name,
      ]);
    }
    await testDb.rows(`INSERT INTO friendships (user_low, user_high) VALUES ($1, $2)`, [v, friend]);
    // Three people play an unreviewed URL — popularity alone never lists it.
    unlistedId = (await addGame(unlistedUrl, friend)).game.id;
    await addGame(unlistedUrl, stranger);
    await addGame(unlistedUrl, v);
    // The viewer plays Wordle; the friend plays Wordle and Globle.
    await addGame("https://www.nytimes.com/games/wordle", v);
    await addGame("https://www.nytimes.com/games/wordle", friend);
    await addGame("https://globle-game.com", friend);
  });

  it("lists every catalog registry game, even with zero players", async () => {
    const listed = await catalog();
    const keys = new Set(listed.map((g) => g.game.gameKey));
    for (const def of CATALOG_GAME_DEFINITIONS) expect(keys.has(def.key)).toBe(true);
    expect(listed.some((g) => g.playerCount === 0)).toBe(true);
  });

  it("never lists an unreviewed user-added game, however many play it", async () => {
    const listed = await catalog();
    expect(listed.some((g) => g.game.id === unlistedId)).toBe(false);
    expect(listed.every((g) => g.game.gameKey !== null)).toBe(true);
  });

  it("counts every player platform-wide, names nobody, and tags inMyGames", async () => {
    const listed = await catalog();
    const wordle = listed.find((g) => g.game.gameKey === "wordle");
    expect(wordle?.inMyGames).toBe(true);
    expect(wordle?.playerCount).toBeGreaterThanOrEqual(2);
    expect(wordle).not.toHaveProperty("friends");
    const asStranger = await catalog(stranger);
    expect(asStranger.find((g) => g.game.gameKey === "wordle")).toMatchObject({
      playerCount: wordle?.playerCount,
      inMyGames: false,
    });
  });

  it("sorts most played first", async () => {
    const counts = (await catalog()).map((g) => g.playerCount);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });
});

describe("GET /v1/games/catalog — playedBefore, the caller's own past games", () => {
  const wordleUrl = "https://www.nytimes.com/games/wordle";
  const globleUrl = "https://globle-game.com";

  async function read(asUser: string) {
    const res = await gameRoutes.request("/catalog", { headers: authHeaders(asUser) });
    expect(res.status).toBe(200);
    return (await res.json()) as {
      games: { game: { id: string }; inMyGames: boolean }[];
      playedBefore: { game: { id: string; url: string }; scoreCount: number }[];
    };
  }
  const post = async (gameId: string, asUser: string, periodKey: string) => {
    const res = await gameRoutes.request(`/${gameId}/scores`, {
      method: "PUT",
      headers: authHeaders(asUser),
      body: JSON.stringify({ periodKey, scoreRaw: "Wordle 1,234 4/6" }),
    });
    expect(res.status).toBe(200);
  };
  const remove = async (gameId: string, asUser: string) => {
    const res = await gameRoutes.request(`/${gameId}`, {
      method: "DELETE",
      headers: authHeaders(asUser),
    });
    expect(res.status).toBe(200);
  };
  const newPlayer = async () => {
    const id = randomUUID();
    await testDb.rows(
      `INSERT INTO users (id, email, display_name) VALUES ($1, $2, 'Past Player')`,
      [id, `${id}@example.com`],
    );
    return id;
  };
  /** A player with one score in Wordle and two in a game no catalog lists, both in My Games. */
  const playerWithScores = async () => {
    const player = await newPlayer();
    const unlistedUrl = `https://${player}.example.com/daily`;
    const wordle = (await addGame(wordleUrl, player)).game.id;
    const unlisted = (await addGame(unlistedUrl, player)).game.id;
    await post(wordle, player, "2026-06-01");
    await post(unlisted, player, "2026-06-01");
    await post(unlisted, player, "2026-06-02");
    return { player, wordle, unlisted, unlistedUrl };
  };

  it("is empty for a player with no past games, scores or not", async () => {
    expect((await read(await newPlayer())).playedBefore).toEqual([]);
    // Still in My Games, so not a past game.
    const { player } = await playerWithScores();
    expect((await read(player)).playedBefore).toEqual([]);
    // Removing a game that was never played leaves nothing behind either.
    const globle = (await addGame(globleUrl, player)).game.id;
    await remove(globle, player);
    expect((await read(player)).playedBefore).toEqual([]);
  });

  it("carries removed games with their score counts, listed or not, only to their player", async () => {
    const { player, wordle, unlisted, unlistedUrl } = await playerWithScores();
    await remove(wordle, player);
    await remove(unlisted, player);
    const mine = await read(player);
    expect(mine.playedBefore.map((p) => [p.game.id, p.scoreCount])).toEqual([
      [unlisted, 2],
      [wordle, 1],
    ]);
    expect(mine.playedBefore[0]?.game.url).toBe(unlistedUrl);
    // The listing itself is unchanged: the unreviewed game is still not in it.
    expect(mine.games.some((g) => g.game.id === unlisted)).toBe(false);
    expect(mine.games.find((g) => g.game.id === wordle)?.inMyGames).toBe(false);
    expect((await read(await newPlayer())).playedBefore).toEqual([]);
  });

  it("drops a game once it is added again, at the end of the list", async () => {
    const { player, wordle, unlisted, unlistedUrl } = await playerWithScores();
    await remove(wordle, player);
    await remove(unlisted, player);
    await addGame(globleUrl, player);
    await addGame(unlistedUrl, player);
    expect((await read(player)).playedBefore.map((p) => p.game.id)).toEqual([wordle]);
    expect((await myGames(player)).games.at(-1)?.gameId).toBe(unlisted);
  });
});

describe("PUT /v1/games/:id/score-spec — the teach flow", () => {
  const exampleRaw = "Squardle #512\nStreak: 14 🔥\n🟩🟩🟨⬜⬜\n🟩🟩🟩🟩🟩\n3/6";
  const teachBody = {
    spec: { rules: [{ kind: "capture", pattern: "(\\d+)\\s*\\/\\s*6\\b" }] },
    exampleRaw,
    expectedValue: 3,
    scoreDirection: "asc" as const,
  };

  async function teach(gameId: string, body: unknown, asUser = userId) {
    return gameRoutes.request(`/${gameId}/score-spec`, {
      method: "PUT",
      headers: authHeaders(asUser),
      body: JSON.stringify(body),
    });
  }

  it("stores the parser + summary spec and returns both on the game shape", async () => {
    const { game } = await addGame("https://squardle.example.com");
    const summarySpec = {
      rules: [{ kind: "matchLines", pattern: "^[^A-Za-z]+$" }],
    };
    const res = await teach(game.id, { ...teachBody, summarySpec });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      game: { scoreSpec: unknown; summarySpec: unknown; scoreDirection: string };
    };
    expect(body.game.scoreSpec).toEqual(teachBody.spec);
    expect(body.game.summarySpec).toEqual(summarySpec);
    expect(body.game.scoreDirection).toBe("asc");
  });

  it("rejects a summary spec that renders the teaching example to nothing", async () => {
    const { game } = await addGame("https://squardle2.example.com");
    const res = await teach(game.id, {
      ...teachBody,
      summarySpec: { rules: [{ kind: "matchLines", pattern: "^never matches$" }] },
    });
    expect(res.status).toBe(400);
    const stored = await testDb.rows<{ summary_spec: unknown }>(
      `SELECT summary_spec FROM games WHERE id = $1`,
      [game.id],
    );
    expect(stored[0]?.summary_spec).toBeNull();
  });

  it("re-teaching without a summary spec clears the previously taught one", async () => {
    const { game } = await addGame("https://squardle3.example.com");
    const withSummary = await teach(game.id, {
      ...teachBody,
      summarySpec: { rules: [{ kind: "matchLines", pattern: "^[^A-Za-z]+$" }] },
    });
    expect(withSummary.status).toBe(200);
    // Re-teach is admin-only now (the game already has a spec).
    const res = await teach(game.id, teachBody, adminUserId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { game: { summarySpec: unknown } };
    expect(body.game.summarySpec).toBeNull();
  });

  it("rejects teaching a registry game", async () => {
    const seeded = await testDb.rows<{ id: string }>(
      `SELECT id FROM games WHERE game_key = 'wordle'`,
    );
    const res = await teach(seeded[0]!.id, teachBody);
    expect(res.status).toBe(400);
  });

  it("rejects a spec that doesn't reproduce the expected score on the example", async () => {
    const { game } = await addGame("https://squardle4.example.com");
    const res = await teach(game.id, { ...teachBody, expectedValue: 99 });
    expect(res.status).toBe(400);
  });

  it("audits every successful teach in game_spec_revisions (who, what, from which example)", async () => {
    const { game } = await addGame("https://squardle5.example.com");
    const summarySpec = { rules: [{ kind: "matchLines", pattern: "^[^A-Za-z]+$" }] };
    // First teach is open (no spec yet); the re-teach must be an admin.
    expect((await teach(game.id, { ...teachBody, summarySpec })).status).toBe(200);
    expect(
      (await teach(game.id, { ...teachBody, scoreDirection: "desc" }, adminUserId)).status,
    ).toBe(200);

    const revisions = await testDb.rows<{
      taught_by: string;
      score_spec: unknown;
      score_direction: string;
      summary_spec: unknown;
      example_raw: string;
    }>(
      `SELECT taught_by, score_spec, score_direction, summary_spec, example_raw
       FROM game_spec_revisions WHERE game_id = $1 ORDER BY created_at`,
      [game.id],
    );
    expect(revisions).toHaveLength(2);
    expect(revisions[0]).toEqual({
      taught_by: userId,
      score_spec: teachBody.spec,
      score_direction: "asc",
      summary_spec: summarySpec,
      example_raw: exampleRaw,
    });
    // The re-teach appends (never rewrites) and records its own values — the
    // first revision stays intact as the revert target.
    expect(revisions[1]).toMatchObject({
      taught_by: adminUserId,
      score_direction: "desc",
      summary_spec: null,
    });
  });

  it("writes no revision row for a rejected teach", async () => {
    const { game } = await addGame("https://squardle6.example.com");
    expect((await teach(game.id, { ...teachBody, expectedValue: 99 })).status).toBe(400);
    const revisions = await testDb.rows(`SELECT id FROM game_spec_revisions WHERE game_id = $1`, [
      game.id,
    ]);
    expect(revisions).toHaveLength(0);
  });

  it("lets any member teach a game's FIRST spec (no spec yet, non-admin)", async () => {
    const { game } = await addGame("https://squardle-first.example.com");
    // userId is a non-admin; the game has no spec, so the first teach is open.
    expect((await teach(game.id, teachBody, userId)).status).toBe(200);
  });

  it("blocks a non-admin from re-teaching an already-taught game (spec intact)", async () => {
    const { game } = await addGame("https://squardle-reteach.example.com");
    expect((await teach(game.id, teachBody, userId)).status).toBe(200);
    // The game now has a spec; a non-admin — even the original teacher — is 403.
    const res = await teach(game.id, { ...teachBody, scoreDirection: "desc" }, userId);
    expect(res.status).toBe(403);
    const stored = await testDb.rows<{ score_direction: string }>(
      `SELECT score_direction FROM games WHERE id = $1`,
      [game.id],
    );
    expect(stored[0]?.score_direction).toBe("asc");
    const revisions = await testDb.rows(`SELECT id FROM game_spec_revisions WHERE game_id = $1`, [
      game.id,
    ]);
    expect(revisions).toHaveLength(1);
  });

  it("lets an admin re-teach an already-taught game", async () => {
    const { game } = await addGame("https://squardle-admin-reteach.example.com");
    expect((await teach(game.id, teachBody, userId)).status).toBe(200);
    const res = await teach(game.id, { ...teachBody, scoreDirection: "desc" }, adminUserId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { game: { scoreDirection: string } };
    expect(body.game.scoreDirection).toBe("desc");
  });
});

describe("requires auth", () => {
  it("401s without a bearer token", async () => {
    const res = await gameRoutes.request("/");
    expect(res.status).toBe(401);
  });
});

describe("the dropped item_scores table stays gone", () => {
  // item_scores was dropped (migration 0038) after the Lists-side leaderboard
  // surface was retired. Guard against any code path resurrecting a reference
  // to it — a reference would now fail at runtime against a table that no
  // longer exists.
  it("the games modules never reference the old leaderboard tables", () => {
    for (const file of ["src/routes/v1/games.ts", "src/lib/gamePositions.ts"]) {
      const source = readFileSync(file, "utf8");
      expect(source.includes("item_scores"), `${file} references item_scores`).toBe(false);
      expect(source.includes("itemScores"), `${file} references itemScores`).toBe(false);
    }
  });
});

describe("score replies", () => {
  it("keeps a flat, private conversation per result and handles retries and deletion", async () => {
    const owner = "00000000-0000-4000-8000-0000000007c1";
    const author = "00000000-0000-4000-8000-0000000007c2";
    const friend = "00000000-0000-4000-8000-0000000007c3";
    for (const id of [owner, author, friend]) {
      await testDb.rows("INSERT INTO users (id,email,display_name) VALUES ($1,$2,'Tester')", [
        id,
        `${id}@example.com`,
      ]);
    }
    const link = async (a: string, b: string) =>
      testDb.rows("INSERT INTO friendships (user_low,user_high,requested_by) values ($1,$2,$1)", [
        a,
        b,
      ]);
    await link(owner, author);
    await link(owner, friend);
    const [game] = await testDb.rows<{ id: string }>(
      "SELECT id FROM games WHERE game_key='wordle'",
    );
    const path = `/${game?.id}/scores`;
    const periodKey = "2026-10-15";
    const thread = `${path}/${periodKey}/${owner}/comments`;
    const request = (url: string, as: string, method = "GET", body?: unknown) =>
      gameRoutes.request(url, { headers: authHeaders(as), method, body: JSON.stringify(body) });
    const send = (as: string, body: string, requestId = "example1") =>
      request(thread, as, "POST", { body, requestId });
    const count = async (as: string) => {
      const board = await request(`/${game?.id}/leaderboard?period=${periodKey}`, as);
      const data = (await board.json()) as { entries: GameStandingsEntry[] };
      return data.entries.find((e) => e.userId === owner)?.commentCount;
    };
    const postScore = () =>
      request(path, owner, "PUT", { periodKey, scoreRaw: "Wordle 1,449 3/6", note: "Lucky!" });
    expect((await send(author, "Too soon")).status).toBe(404);
    expect((await postScore()).status).toBe(200);
    expect((await send(userId, "Stranger")).status).toBe(404);
    expect((await send(author, "  ")).status).toBe(400);
    expect((await send(author, "a".repeat(281))).status).toBe(400);
    expect((await send(author, "  Nice  ")).status).toBe(201);
    expect((await send(author, "Nice")).status).toBe(200);
    const tagged = { body: "Again", requestId: "example2", spoiler: true };
    expect((await request(thread, author, "POST", { ...tagged, spoiler: "yes" })).status).toBe(400);
    expect((await request(thread, author, "POST", tagged)).status).toBe(201);
    expect((await request(thread, author, "POST", tagged)).status).toBe(200);
    expect((await send(author, "Again", "example2")).status).toBe(409);
    expect((await send(owner, "Thanks")).status).toBe(201);
    await postScore();
    expect(await count(owner)).toBe(3);
    expect(await count(friend)).toBe(1);
    const read = async (as: string, url = thread) => {
      const res = await request(url, as);
      expect(res.status).toBe(200);
      return (await res.json()) as import("@workshop/shared/scoreComments").ScoreCommentsPage;
    };
    expect((await read(friend)).comments.map((r) => r.body)).toEqual(["Thanks"]);
    await link(author, friend);
    const replies = (await read(friend)).comments;
    expect(replies.map((r) => r.body)).toEqual(["Nice", "Again", "Thanks"]);
    expect(replies.map((r) => r.spoiler)).toEqual([false, true, false]);
    const replyId = replies[0]?.id;
    expect((await request(`${thread}/${replyId}`, owner, "DELETE")).status).toBe(404);
    const { moderationRoutes } = await import("./moderation.js");
    const report = () =>
      moderationRoutes.request("/reports", {
        method: "POST",
        headers: authHeaders(friend),
        body: JSON.stringify({
          targetUserId: author,
          commentId: replyId,
          contentKind: "comment",
          reason: "spam",
        }),
      });
    expect((await report()).status).toBe(201);
    await testDb.rows("INSERT INTO user_blocks (blocker_id,blocked_id) VALUES ($1,$2)", [
      author,
      friend,
    ]);
    expect((await report()).status).toBe(404);
    expect(await count(friend)).toBe(1);
    expect((await read(friend)).comments).toHaveLength(1);
    expect((await request(`${thread}/${replyId}`, author, "DELETE")).status).toBe(200);
    expect(
      await testDb.rows("select content_snapshot from content_reports where comment_id=$1", [
        replyId,
      ]),
    ).toEqual([{ content_snapshot: "Nice" }]);
    await testDb.rows(
      `insert into game_score_comments(game_id,score_user_id,period_key,author_id,request_id,body)
    select $1,$2,$3,$2,i::text,'reply' from generate_series(1,32) i`,
      [game?.id, owner, periodKey],
    );
    const recent = await read(owner);
    expect(recent.comments).toHaveLength(30);
    expect(recent.total).toBe(34);
    const previous = await read(owner, `${thread}?at=${recent.older?.at}&id=${recent.older?.id}`);
    expect(previous.older).toBeNull();
    expect(new Set([...recent.comments, ...previous.comments].map((r) => r.id)).size).toBe(34);
    await testDb.rows("INSERT INTO user_blocks (blocker_id,blocked_id) VALUES ($1,$2)", [
      owner,
      author,
    ]);
    expect((await send(author, "Blocked")).status).toBe(404);
    expect((await request(thread, author)).status).toBe(404);
    expect(await count(owner)).toBe(33);
    await request(`${path}/${periodKey}`, owner, "DELETE");
    await postScore();
    expect(await count(owner)).toBe(0);
  });
});
