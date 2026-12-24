// Player notes on scores (`PUT /v1/games/:id/scores/:periodKey/note`, rules in
// `lib/scoreNotes.ts`). Real SQL on in-memory PGlite with the drizzle/
// migrations applied, like games.test.ts: the claims are DB behaviours (a
// re-post keeps the note, clearing the score drops it, friends see it).

import { PGlite } from "@electric-sql/pglite";
import type { GameLeaderboardResponse, GamesResponse } from "@workshop/shared/games";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { signSession } from "../../lib/session.js";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../../db/client.js", () => ({
  getDb: () => testDb,
}));
vi.mock("./link-preview.js", () => ({
  resolveLinkPreview: () => Promise.reject(new Error("network disabled in tests")),
}));

import { resetConfigForTesting } from "../../lib/config.js";
import { cleanScoreNote, validateScoreNote } from "../../lib/scoreNotes.js";
import { gameRoutes } from "./games.js";

const me = "00000000-0000-4000-8000-0000000000c1";
const friend = "00000000-0000-4000-8000-0000000000c2";
const stranger = "00000000-0000-4000-8000-0000000000c3";
const DAY = "2026-12-07";

function headers(asUser: string): Record<string, string> {
  return { Authorization: `Bearer ${signSession(asUser)}`, "Content-Type": "application/json" };
}

async function rows<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  return (await client.query<T>(query, params)).rows;
}

let gameId: string;

async function post(scoreRaw: string, asUser = me, periodKey = DAY) {
  const res = await gameRoutes.request(`/${gameId}/scores`, {
    method: "PUT",
    headers: headers(asUser),
    body: JSON.stringify({ periodKey, scoreRaw }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { score: { note?: string | null; updatedAt: string } };
}

function setNote(note: unknown, asUser = me, periodKey = DAY) {
  return gameRoutes.request(`/${gameId}/scores/${periodKey}/note`, {
    method: "PUT",
    headers: headers(asUser),
    body: JSON.stringify({ note }),
  });
}

async function board(asUser: string, periodKey = DAY) {
  const res = await gameRoutes.request(`/${gameId}/leaderboard?period=${periodKey}`, {
    headers: headers(asUser),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as GameLeaderboardResponse;
}

async function storedNote(asUser = me, periodKey = DAY) {
  const r = await rows<{ note: string | null }>(
    "SELECT note FROM game_scores WHERE game_id = $1 AND user_id = $2 AND period_key = $3",
    [gameId, asUser, periodKey],
  );
  return r[0]?.note;
}

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);
  testDb = drizzle(new PGlite());
  await migrate(testDb, { migrationsFolder: "./drizzle" });
  await rows(
    `INSERT INTO users (id, email, display_name) VALUES
       ($1, 'notes-me@example.com', 'Me'),
       ($2, 'notes-friend@example.com', 'Friend'),
       ($3, 'notes-stranger@example.com', 'Stranger')`,
    [me, friend, stranger],
  );
  await rows("INSERT INTO friendships (user_low, user_high) VALUES ($1, $2)", [me, friend]);
  const res = await gameRoutes.request("/", {
    method: "POST",
    headers: headers(me),
    body: JSON.stringify({ url: "https://score-notes-test.example.com" }),
  });
  expect(res.status).toBe(201);
  gameId = ((await res.json()) as { game: { id: string } }).game.id;
}, 60_000);

describe("cleanScoreNote / validateScoreNote", () => {
  it("folds whitespace and line breaks to one line and trims", () => {
    expect(cleanScoreNote("  left hand\n\n only  ")).toBe("left hand only");
  });
  it("treats blank and null as no note", () => {
    expect(cleanScoreNote("   \n ")).toBeNull();
    expect(cleanScoreNote(null)).toBeNull();
  });
  it("drops hidden characters", () => {
    expect(cleanScoreNote("no​ hints‮")).toBe("no hints");
  });
  it("counts characters, not UTF-16 units", () => {
    expect(validateScoreNote("🙈".repeat(80))).toEqual({ ok: true, note: "🙈".repeat(80) });
    expect(validateScoreNote("a".repeat(81))).toMatchObject({ ok: false, code: "TOO_LONG" });
  });
  it("rejects slurs like names and score text", () => {
    expect(validateScoreNote("you retard")).toMatchObject({
      ok: false,
      code: "OBJECTIONABLE_CONTENT",
    });
  });
});

describe("PUT /v1/games/:id/scores/:periodKey/note", () => {
  it("404s when the caller has no score that day", async () => {
    const res = await setNote("no hints", me, "2026-12-01");
    expect(res.status).toBe(404);
  });

  it("sets a note on my score without touching the score or its posted time", async () => {
    const posted = await post("got it in 3");
    const before = await rows<{ score_raw: string; updated_at: Date }>(
      "SELECT score_raw, updated_at FROM game_scores WHERE game_id = $1 AND user_id = $2",
      [gameId, me],
    );
    const res = await setNote("  played\ntogether ");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ note: "played together" });
    const after = await rows<{ score_raw: string; updated_at: Date }>(
      "SELECT score_raw, updated_at FROM game_scores WHERE game_id = $1 AND user_id = $2",
      [gameId, me],
    );
    expect(after).toEqual(before);
    expect(posted.score.note ?? null).toBeNull();
  });

  it("shows the note to me and my friends on the board and the home list", async () => {
    const mine = await board(me);
    expect(mine.entries.find((e) => e.userId === me)?.note).toBe("played together");
    const theirs = await board(friend);
    expect(theirs.entries.find((e) => e.userId === me)?.note).toBe("played together");
    const list = await gameRoutes.request(`/?period=${DAY}`, { headers: headers(me) });
    const body = (await list.json()) as GamesResponse;
    const entry = body.games
      .find((g) => g.gameId === gameId)
      ?.standings.entries.find((e) => e.userId === me);
    expect(entry?.note).toBe("played together");
  });

  it("does not show to someone outside the friend graph", async () => {
    const theirs = await board(stranger);
    expect(theirs.entries.find((e) => e.userId === me)).toBeUndefined();
  });

  it("keeps the note when the score is re-posted, and returns it on the post", async () => {
    const posted = await post("got it in 2");
    expect(posted.score.note).toBe("played together");
    expect(await storedNote()).toBe("played together");
  });

  it("never changes the rank", async () => {
    await post("got it in 5", friend);
    const before = (await board(me)).entries.map((e) => [e.userId, e.rank]);
    await setNote("I cheated", friend);
    const after = (await board(me)).entries.map((e) => [e.userId, e.rank]);
    expect(after).toEqual(before);
  });

  it("only ever writes the caller's own row", async () => {
    await setNote("hijack", friend);
    expect(await storedNote(me)).toBe("played together");
    expect(await storedNote(friend)).toBe("hijack");
  });

  it("clears with null or blank", async () => {
    expect((await setNote(null)).status).toBe(200);
    expect(await storedNote()).toBeNull();
    await setNote("no hints");
    const res = await setNote("   ");
    expect(await res.json()).toEqual({ note: null });
    expect(await storedNote()).toBeNull();
  });

  it("400s a note that is too long or objectionable, and keeps the old one", async () => {
    await setNote("no hints");
    const long = await setNote("a".repeat(81));
    expect(long.status).toBe(400);
    const slur = await setNote("kys");
    expect(slur.status).toBe(400);
    expect(((await slur.json()) as { details?: { code?: string } }).details?.code).toBe(
      "OBJECTIONABLE_CONTENT",
    );
    expect(await storedNote()).toBe("no hints");
  });

  it("400s a body without a note field", async () => {
    expect((await setNote(undefined)).status).toBe(400);
  });

  it("goes away with the score", async () => {
    const res = await gameRoutes.request(`/${gameId}/scores/${DAY}`, {
      method: "DELETE",
      headers: headers(me),
    });
    expect(res.status).toBe(200);
    await post("got it in 4");
    expect(await storedNote()).toBeNull();
  });
});

// A note can also ride on the score post itself (the paste box's optional
// note field). Both write paths take it: teach v2 and the legacy handler.
describe.each([
  ["teach v2 write path", "on"],
  ["legacy write path", "off"],
])("PUT /v1/games/:id/scores with a note — %s", (_label, teach) => {
  const day = teach === "on" ? "2026-11-20" : "2026-11-21";

  async function postWith(body: Record<string, unknown>) {
    process.env.GAME_TEACH = teach;
    resetConfigForTesting();
    try {
      return await gameRoutes.request(`/${gameId}/scores`, {
        method: "PUT",
        headers: headers(me),
        body: JSON.stringify({ periodKey: day, ...body }),
      });
    } finally {
      delete process.env.GAME_TEACH;
      resetConfigForTesting();
    }
  }

  it("stores a cleaned note with the score and returns it", async () => {
    const res = await postWith({ scoreRaw: "got it in 3", note: " no\n hints " });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { score: { note: string | null } }).score.note).toBe("no hints");
    expect(await storedNote(me, day)).toBe("no hints");
  });

  it("keeps the note when a re-post leaves it out", async () => {
    expect((await postWith({ scoreRaw: "got it in 2" })).status).toBe(200);
    expect(await storedNote(me, day)).toBe("no hints");
  });

  it("keeps the spoiler flag through a repost and supports changing just the flag", async () => {
    const marked = await postWith({
      scoreRaw: "got it in 2",
      note: "two vowels",
      noteSpoiler: true,
    });
    expect(await marked.json()).toMatchObject({ score: { noteSpoiler: true } });
    await postWith({ scoreRaw: "got it in 2" });
    const mine = async () => (await board(friend, day)).entries.find((e) => e.userId === me);
    expect(await mine()).toMatchObject({ note: "two vowels", noteSpoiler: true });
    const update = await gameRoutes.request(`/${gameId}/scores/${day}/note`, {
      method: "PUT",
      headers: headers(me),
      body: JSON.stringify({ note: "two vowels", noteSpoiler: false }),
    });
    expect(update.status).toBe(200);
    expect((await mine())?.noteSpoiler).toBeFalsy();
  });

  it("clears the note with null", async () => {
    expect((await postWith({ scoreRaw: "got it in 2", note: null })).status).toBe(200);
    expect(await storedNote(me, day)).toBeNull();
  });

  it("refuses the whole post for a bad note, saving nothing", async () => {
    const res = await postWith({ scoreRaw: "got it in 5", note: "a".repeat(81) });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { details?: { code?: string } }).details?.code).toBe("TOO_LONG");
    const stored = await rows<{ score_raw: string }>(
      "SELECT score_raw FROM game_scores WHERE game_id = $1 AND user_id = $2 AND period_key = $3",
      [gameId, me, day],
    );
    expect(stored[0]?.score_raw).toBe("got it in 2");
  });
});
