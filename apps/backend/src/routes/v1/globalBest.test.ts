// The anonymous daily global best (`lib/globalBest.ts`), through the real
// routes on a migrated in-memory Postgres. Every test makes its own players
// and games, so it passes alone and shuffled.

import { randomUUID } from "node:crypto";
import type {
  ClearGameScoreResponse,
  GameLeaderboardResponse,
  GlobalBest,
  UpdateGlobalBestRequest,
  UpsertGameScoreResponse,
} from "@workshop/shared/games";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signSession } from "../../lib/session.js";
import { createTestDb, type TestDb } from "../../test/createTestDb.js";

let testDb: TestDb;

vi.mock("../../db/client.js", () => ({ getDb: () => testDb.db }));
vi.mock("./link-preview.js", () => ({
  resolveLinkPreview: () => Promise.reject(new Error("network disabled in tests")),
}));

import { deleteUserAccount } from "../../lib/accountDeletion.js";
import { resetConfigForTesting } from "../../lib/config.js";
import { gameRoutes } from "./games.js";
import { meRoutes } from "./me.js";

const DAY = "2026-12-07";
const NEXT_DAY = "2026-12-08";

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);
  testDb = await createTestDb();
  resetConfigForTesting();
}, 60_000);
afterAll(() => testDb?.close());

function headers(userId: string, impersonatorUserId?: string) {
  return {
    Authorization: `Bearer ${signSession(userId, impersonatorUserId ? { impersonatorUserId } : {})}`,
    "Content-Type": "application/json",
  };
}

async function player(name = "Player"): Promise<string> {
  const id = randomUUID();
  await testDb.rows("INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)", [
    id,
    `${id}@example.com`,
    name,
  ]);
  return id;
}

async function choose(userId: string, body: UpdateGlobalBestRequest) {
  const res = await meRoutes.request("/global-best", {
    method: "PUT",
    headers: headers(userId),
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
  return res.json();
}

async function optedIn(): Promise<string> {
  const id = await player();
  await choose(id, { sharing: true });
  return id;
}

/** A game whose own parser reads the whole share as the score. */
async function game(direction: "asc" | "desc" = "desc"): Promise<string> {
  const id = randomUUID();
  await testDb.rows(
    `INSERT INTO games (id, url, normalized_url, title, score_direction, parse_code)
     VALUES ($1, $2, $3, 'Test game', $4, 'function parse(raw) { return null; }')`,
    [id, `https://${id}.example.com`, `${id}.example.com`, direction],
  );
  return id;
}

async function post(userId: string, gameId: string, score: number, day = DAY, as?: string) {
  const res = await gameRoutes.request(`/${gameId}/scores`, {
    method: "PUT",
    headers: headers(userId, as),
    body: JSON.stringify({ periodKey: day, scoreRaw: `Test game ${score}` }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as UpsertGameScoreResponse;
  // Code parsing is off in this file: write the reading it would have stored.
  await testDb.rows(
    `UPDATE game_scores SET score_value = $4, score_source = 'parsed', parse_status = 'score'
     WHERE game_id = $1 AND user_id = $2 AND period_key = $3`,
    [gameId, userId, day, score],
  );
  return body;
}

async function read(viewer: string, gameId: string, day = DAY) {
  const res = await gameRoutes.request(`/${gameId}/leaderboard?period=${day}`, {
    headers: headers(viewer),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as GameLeaderboardResponse;
}

const best = async (viewer: string, gameId: string, day = DAY) =>
  (await read(viewer, gameId, day)).globalBest?.scoreValue;

/** `scores.length` opted-in strangers who each posted one. */
async function crowd(gameId: string, scores: number[], day = DAY): Promise<string[]> {
  const ids: string[] = [];
  for (const score of scores) {
    const id = await optedIn();
    await post(id, gameId, score, day);
    ids.push(id);
  }
  return ids;
}

describe("what the global best is", () => {
  it("covers players outside the viewer's friends, and leaves the friends board alone", async () => {
    const viewer = await player("Viewer");
    const friend = await player("Friend");
    const [low, high] = [viewer, friend].sort();
    await testDb.rows("INSERT INTO friendships (user_low, user_high) VALUES ($1, $2)", [low, high]);
    const g = await game();
    await post(viewer, g, 10);
    await post(friend, g, 20);
    await crowd(g, [30, 99, 50]);

    const board = await read(viewer, g);
    expect(board.globalBest).toEqual({ scoreValue: 99, sharing: false, scoreShared: false });
    expect(board.entries.map((e) => [e.userId, e.rank])).toEqual([
      [friend, 1],
      [viewer, 2],
    ]);
  });

  it("is the lowest score when lower is better", async () => {
    const g = await game("asc");
    await crowd(g, [61, 42.5, 300]);
    expect(await best(await player(), g)).toBe(42.5);
  });

  it("is separate for each game and each day", async () => {
    const [one, two] = [await game(), await game()];
    await crowd(one, [1, 2, 3]);
    await crowd(two, [10, 20, 30]);
    await crowd(one, [100, 200, 300], NEXT_DAY);
    const viewer = await player();
    expect(await best(viewer, one)).toBe(3);
    expect(await best(viewer, two)).toBe(30);
    expect(await best(viewer, one, NEXT_DAY)).toBe(300);
    expect(await best(viewer, two, NEXT_DAY)).toBeNull();
  });

  it("takes corrections in both directions, a late result and a clear", async () => {
    const g = await game();
    const [, , leader] = await crowd(g, [10, 20, 90]);
    const viewer = await player();
    await post(leader as string, g, 40);
    expect(await best(viewer, g)).toBe(40);
    const late = await optedIn();
    await post(late, g, 70);
    expect(await best(viewer, g)).toBe(70);

    const res = await gameRoutes.request(`/${g}/scores/${DAY}`, {
      method: "DELETE",
      headers: headers(late),
    });
    const cleared = (await res.json()) as ClearGameScoreResponse;
    expect(cleared.globalBest).toEqual({ scoreValue: 40, sharing: true, scoreShared: false });
    expect(await best(viewer, g)).toBe(40);
  });

  it("only counts what the game's own parser read", async () => {
    const g = await game();
    await crowd(g, [10, 20, 30]);
    const bad = await crowd(g, [901, 902, 903, 904, 905]);
    const set = (userId: string | undefined, columns: string) =>
      testDb.rows(`UPDATE game_scores SET ${columns} WHERE game_id = $1 AND user_id = $2`, [
        g,
        userId,
      ]);
    await set(bad[0], "score_source = 'picked'");
    await set(bad[1], "parse_status = 'failed', score_value = NULL");
    await set(bad[2], "parse_status = 'no_result', score_value = NULL");
    await set(bad[3], "score_source = NULL, parse_status = NULL");
    await set(bad[4], "score_value = 'NaN'");
    expect(await best(await player(), g)).toBe(30);
  });

  it("is absent for a game nothing can read", async () => {
    const g = await game();
    await testDb.rows("UPDATE games SET parse_code = NULL WHERE id = $1", [g]);
    expect(await read(await player(), g)).not.toHaveProperty("globalBest");
  });
});

describe("consent", () => {
  it("counts nothing by default, from any client", async () => {
    const g = await game();
    for (const score of [1, 2, 3, 4]) await post(await player(), g, score);
    expect(await best(await player(), g)).toBeNull();
  });

  it("never counts a score from before the opt-in, except the one it was given for", async () => {
    const g = await game();
    const other = await game();
    await crowd(g, [10, 20, 30]);
    await crowd(other, [10, 20, 30]);
    const me = await player();
    await post(me, g, 99);
    await post(me, other, 99);
    await post(me, g, 98, NEXT_DAY);

    await choose(me, { sharing: true, score: { gameId: g, periodKey: DAY } });
    expect((await read(me, g)).globalBest).toEqual({
      scoreValue: 99,
      sharing: true,
      scoreShared: true,
    });
    expect((await read(me, other)).globalBest).toEqual({
      scoreValue: 30,
      sharing: true,
      scoreShared: false,
    });
    expect((await read(me, g, NEXT_DAY)).globalBest?.scoreShared).toBe(false);
  });

  it("cannot be given for someone else's score", async () => {
    const g = await game();
    await crowd(g, [10, 20, 30]);
    const victim = await player();
    await post(victim, g, 99);
    await choose(await player(), { sharing: true, score: { gameId: g, periodKey: DAY } });
    expect(await best(await player(), g)).toBe(30);
  });

  it("stops counting every score at once on opt-out, and opting in again brings none back", async () => {
    const g = await game();
    await crowd(g, [10, 20, 30]);
    const me = await optedIn();
    await post(me, g, 99);
    const viewer = await player();
    expect(await best(viewer, g)).toBe(99);

    await choose(me, { sharing: false });
    expect(await best(viewer, g)).toBe(30);
    await choose(me, { sharing: true });
    expect(await best(viewer, g)).toBe(30);
    // A new post is a new choice.
    await post(me, g, 98);
    expect(await best(viewer, g)).toBe(98);
  });

  it("goes with the account", async () => {
    const g = await game();
    const [, , , leader] = await crowd(g, [10, 20, 30, 99]);
    await deleteUserAccount(leader as string);
    expect(await best(await player(), g)).toBe(30);
    expect(
      await testDb.rows("SELECT 1 FROM global_score_consents WHERE user_id = $1", [leader]),
    ).toEqual([]);
  });

  it("belongs to the player, not an admin impersonating them", async () => {
    const admin = await player("Admin");
    const target = await player("Target");
    const res = await meRoutes.request("/global-best", {
      method: "PUT",
      headers: headers(target, admin),
      body: JSON.stringify({ sharing: true }),
    });
    expect(res.status).toBe(403);

    const g = await game();
    await crowd(g, [10, 20, 30]);
    await choose(target, { sharing: true });
    await post(target, g, 99, DAY, admin);
    expect(await best(target, g)).toBe(30);
  });

  it("reads back, needs a session and rejects a malformed choice", async () => {
    const me = await player();
    const get = async () =>
      (await meRoutes.request("/global-best", { headers: headers(me) })).json();
    expect(await get()).toEqual({ sharing: false });
    await choose(me, { sharing: true });
    expect(await get()).toEqual({ sharing: true });
    expect((await meRoutes.request("/global-best")).status).toBe(401);
    const bad = await meRoutes.request("/global-best", {
      method: "PUT",
      headers: headers(me),
      body: JSON.stringify({ sharing: "yes" }),
    });
    expect(bad.status).toBe(400);
  });
});

describe("what it gives away", () => {
  it("is withheld until three opted-in players have a score that day", async () => {
    const g = await game();
    await crowd(g, [10, 20]);
    const viewer = await player();
    // The viewer's own private score does not make up the number.
    await post(viewer, g, 5);
    expect(await best(viewer, g)).toBeNull();
    await crowd(g, [15]);
    expect(await best(viewer, g)).toBe(20);
  });

  it("answers the same for a sole best and a tie, with no one's identity", async () => {
    const [sole, tied] = [await game(), await game()];
    const me = await optedIn();
    await post(me, sole, 50);
    await post(me, tied, 50);
    await crowd(sole, [10, 20]);
    await crowd(tied, [50, 20]);
    const expected: GlobalBest = { scoreValue: 50, sharing: true, scoreShared: true };
    // toEqual also fails on any extra field.
    expect((await read(me, sole)).globalBest).toEqual(expected);
    expect((await read(me, tied)).globalBest).toEqual(expected);
  });

  it("does not move when a player is blocked, in either direction", async () => {
    const g = await game();
    const [, , leader] = await crowd(g, [10, 20, 99]);
    const viewer = await player();
    await testDb.rows("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)", [
      viewer,
      leader,
    ]);
    expect(await best(viewer, g)).toBe(99);
    await testDb.rows("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)", [
      leader,
      viewer,
    ]);
    const board = await read(viewer, g);
    expect(board.globalBest?.scoreValue).toBe(99);
    expect(JSON.stringify(board)).not.toContain(leader);
  });

  it("needs a session", async () => {
    const res = await gameRoutes.request(`/${await game()}/leaderboard?period=${DAY}`);
    expect(res.status).toBe(401);
  });
});

describe("a post's own response", () => {
  it("carries the best with this post in it", async () => {
    // A registry game: the shared parser reads the share itself.
    const [wordle] = await testDb.rows<{ id: string }>(
      "SELECT id FROM games WHERE game_key = 'wordle'",
    );
    const share = async (userId: string, guesses: number) => {
      const res = await gameRoutes.request(`/${wordle?.id}/scores`, {
        method: "PUT",
        headers: headers(userId),
        body: JSON.stringify({ periodKey: DAY, scoreRaw: `Wordle 1,630 ${guesses}/6` }),
      });
      return (await res.json()) as UpsertGameScoreResponse;
    };
    await share(await optedIn(), 5);
    await share(await optedIn(), 4);
    expect((await share(await optedIn(), 3)).globalBest).toEqual({
      scoreValue: 3,
      sharing: true,
      scoreShared: true,
    });
  });
});
