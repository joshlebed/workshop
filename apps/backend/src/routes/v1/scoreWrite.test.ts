// The one score write path (`lib/scoreWrite.ts`) through both handlers of
// `PUT /v1/games/:id/scores`: the legacy / code-parsing post and teach v2's.
// One account outside the Games beta is moved between the three modes by the
// global flags, so the same row is re-posted by each path in turn. Real
// migrations on in-memory PGlite and the real QuickJS sandbox.

import { PGlite } from "@electric-sql/pglite";
import type { UpsertGameScoreResponse } from "@workshop/shared/games";
import { shiftPeriodKey } from "@workshop/shared/games";
import type { ScorePick } from "@workshop/shared/scoreCandidates";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "../../lib/config.js";
import { signSession } from "../../lib/session.js";

let testDb: ReturnType<typeof drizzle>;
vi.mock("../../db/client.js", () => ({ getDb: () => testDb }));
vi.mock("./link-preview.js", () => ({
  resolveLinkPreview: () => Promise.reject(new Error("network disabled in tests")),
}));
const discord = vi.fn<(content: string, opts?: { kind?: string }) => Promise<void>>(() =>
  Promise.resolve(),
);
vi.mock("../../lib/discord.js", () => ({
  notifyDiscord: (content: string, opts?: { kind?: string }) => discord(content, opts),
}));

import { gameRoutes } from "./games.js";

const today = new Date().toISOString().slice(0, 10);
const day = (ago: number) => shiftPeriodKey(today, -ago);

/** Not a Games beta account: its mode follows the global flags. */
let userCounter = 0;
async function newPlayer(): Promise<string> {
  userCounter += 1;
  const id = `00000000-0000-4000-8000-${String(userCounter).padStart(12, "0")}`;
  await rows(`INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)`, [
    id,
    `player${userCounter}@example.com`,
    `Player ${userCounter}`,
  ]);
  return id;
}

type Mode = "legacy" | "code" | "teach";
function setMode(mode: Mode) {
  process.env.GAME_CODE_PARSING = mode === "legacy" ? "off" : "on";
  process.env.GAME_TEACH = mode === "teach" ? "on" : "off";
  resetConfigForTesting();
}

const krillion = (puzzle: number, score: number) =>
  `Krillion #${puzzle} 🦐\n${score}\n\n🦑🏮🫧🦑🫧🏮`;
const SCORE_AT = "Krillion #81 🦐\n".length;
const scorePick: ScorePick = { kind: "feature", featureId: `number@${SCORE_AT}` };
const WORDLE = "Wordle 1,573 4/6\n\n⬛🟨⬛⬛⬛\n🟩⬛⬛🟨⬛\n🟩🟩🟩⬛⬛\n🟩🟩🟩🟩🟩";

async function rows<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  return (await client.query<T>(query, params)).rows;
}

async function post(userId: string, gameId: string, body: Record<string, unknown>) {
  const res = await gameRoutes.request(`/${gameId}/scores`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${signSession(userId)}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as UpsertGameScoreResponse };
}

let gameCounter = 0;
/** A fresh untaught game whose title names it in every Krillion share. */
async function newGame(): Promise<string> {
  gameCounter += 1;
  const name = `krillionw${gameCounter}`;
  const [row] = await rows<{ id: string }>(
    `INSERT INTO games (normalized_url, url, title) VALUES ($1, $2, 'Krillion') RETURNING id`,
    [`${name}.io`, `https://${name}.io`],
  );
  if (!row) throw new Error("game insert failed");
  return row.id;
}

let wordleId = "";

interface ScoreRow {
  score_raw: string;
  score_value: string | null;
  parse_status: string | null;
  score_summary: string | null;
  score_source: string | null;
  code_version: number | null;
  pick: unknown;
  pick_is_example: boolean;
  pick_adjusted: boolean;
  entry_source: string | null;
  note: string | null;
  created_at: Date;
  updated_at: Date;
}

async function scoreRow(gameId: string, userId: string, periodKey: string) {
  const [row] = await rows<ScoreRow>(
    `SELECT * FROM game_scores WHERE game_id = $1 AND user_id = $2 AND period_key = $3`,
    [gameId, userId, periodKey],
  );
  if (!row) throw new Error("no score");
  return row;
}

/** Everything a post writes except its timestamps. */
const reading = ({ created_at: _c, updated_at: _u, ...rest }: ScoreRow) => rest;

const count = async (query: string, params: unknown[]) =>
  Number((await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${query}`, params))[0]?.n);

const milestonePings = () => discord.mock.calls.filter(([, opts]) => opts?.kind === "milestone");

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);
  process.env.GAME_RECOGNITION = "off";
  process.env.DISCORD_NOTIFY_WEBHOOK_URL = "https://discord.test/webhook";
  delete process.env.OPENAI_API_KEY;
  delete process.env.TYPESAFE_API_KEY;
  setMode("legacy");
  testDb = drizzle(new PGlite());
  await migrate(testDb, { migrationsFolder: "./drizzle" });
  const [wordle] = await rows<{ id: string }>(`SELECT id FROM games WHERE game_key = 'wordle'`);
  if (!wordle) throw new Error("no seeded Wordle");
  wordleId = wordle.id;
}, 60_000);

afterAll(() => {
  delete process.env.GAME_CODE_PARSING;
  delete process.env.GAME_TEACH;
  resetConfigForTesting();
});

beforeEach(async () => {
  await rows("DELETE FROM rate_limits");
  discord.mockClear();
  setMode("legacy");
});

describe("a re-post overwrites every reading column, whichever path wrote it last", () => {
  it("clears a teach pick when the account's next post goes through the legacy path", async () => {
    const player = await newPlayer();
    const gameId = await newGame();

    setMode("teach");
    const picked = await post(player, gameId, {
      periodKey: day(1),
      scoreRaw: krillion(81, 415),
      pick: scorePick,
    });
    expect(picked.status).toBe(200);
    expect(await scoreRow(gameId, player, day(1))).toMatchObject({
      score_value: "415",
      score_source: "picked",
      pick_is_example: true,
      pick: { kind: "feature" },
    });

    // Teach switched off for everyone: the account is back on the legacy parser.
    setMode("legacy");
    const reposted = await post(player, gameId, { periodKey: day(1), scoreRaw: krillion(82, 0) });
    expect(reposted.status).toBe(200);
    // The stale pick would otherwise still be a confirmed training example
    // for a text it was never made from.
    expect(await scoreRow(gameId, player, day(1))).toMatchObject({
      score_raw: krillion(82, 0),
      score_value: "82",
      parse_status: null,
      score_summary: null,
      score_source: null,
      code_version: null,
      pick: null,
      pick_is_example: false,
      pick_adjusted: false,
    });
    expect(await count(`game_scores WHERE game_id = $1 AND pick_is_example`, [gameId])).toBe(0);
  });

  it("legacy → code parsing → teach → legacy on a parsed game leaves no stale field", async () => {
    const player = await newPlayer();
    const periodKey = day(2);

    const legacy = await post(player, wordleId, { periodKey, scoreRaw: WORDLE });
    expect(legacy.status).toBe(200);
    const legacyRow = reading(await scoreRow(wordleId, player, periodKey));
    expect(legacyRow).toMatchObject({ score_value: "4", parse_status: null, code_version: null });

    setMode("code");
    await post(player, wordleId, { periodKey, scoreRaw: WORDLE });
    const codeRow = reading(await scoreRow(wordleId, player, periodKey));
    expect(codeRow).toMatchObject({
      score_value: "4",
      parse_status: "score",
      score_source: "parsed",
      pick: null,
    });
    expect(codeRow.code_version).toBeGreaterThan(0);
    expect(codeRow.score_summary).not.toBeNull();

    // Teach reads ordinary posts with the same stored code: the same row.
    setMode("teach");
    const taught = await post(player, wordleId, { periodKey, scoreRaw: WORDLE, previewSeen: true });
    expect(taught.status).toBe(200);
    expect(reading(await scoreRow(wordleId, player, periodKey))).toEqual(codeRow);

    setMode("legacy");
    await post(player, wordleId, { periodKey, scoreRaw: WORDLE });
    expect(reading(await scoreRow(wordleId, player, periodKey))).toEqual(legacyRow);
  });

  it("keeps the legacy response free of teach fields", async () => {
    const player = await newPlayer();
    const res = await post(player, wordleId, { periodKey: day(3), scoreRaw: WORDLE });
    expect(Object.keys(res.body.score).sort()).toEqual([
      "createdAt",
      "gameId",
      "note",
      "periodKey",
      "scoreRaw",
      "scoreValue",
      "updatedAt",
      "userId",
    ]);
    expect(res.body.teach).toBeUndefined();
    expect(res.body.standings).toBeUndefined();
  });
});

describe("the note", () => {
  it.each<[Mode, Mode]>([
    ["legacy", "teach"],
    ["teach", "legacy"],
  ])(
    "set on the %s path, kept by an omitted note and cleared by null on the %s path",
    async (first, second) => {
      const player = await newPlayer();
      const periodKey = day(4);
      setMode(first);
      await post(player, wordleId, { periodKey, scoreRaw: WORDLE, note: "  no hints " });
      expect((await scoreRow(wordleId, player, periodKey)).note).toBe("no hints");

      setMode(second);
      const kept = await post(player, wordleId, { periodKey, scoreRaw: WORDLE });
      expect(kept.body.score.note).toBe("no hints");
      expect((await scoreRow(wordleId, player, periodKey)).note).toBe("no hints");

      const blank = await post(player, wordleId, { periodKey, scoreRaw: WORDLE, note: "   " });
      expect(blank.body.score.note).toBeNull();

      setMode(first);
      await post(player, wordleId, { periodKey, scoreRaw: WORDLE, note: "played together" });
      setMode(second);
      const cleared = await post(player, wordleId, { periodKey, scoreRaw: WORDLE, note: null });
      expect(cleared.body.score.note).toBeNull();
      expect((await scoreRow(wordleId, player, periodKey)).note).toBeNull();
    },
  );

  it("400s a bad note on either path and stores nothing", async () => {
    for (const mode of ["legacy", "teach"] as const) {
      const player = await newPlayer();
      setMode(mode);
      const res = await post(player, wordleId, {
        periodKey: day(4),
        scoreRaw: WORDLE,
        note: "x".repeat(81),
      });
      expect(res.status).toBe(400);
      expect(await count(`game_scores WHERE user_id = $1`, [player])).toBe(0);
    }
  });
});

describe("the entry surface and the post's side effects", () => {
  it("are the same on both paths: latest surface wins, markers and milestones once", async () => {
    const player = await newPlayer();
    const periodKey = day(5);
    const firstShare = async () =>
      (
        await rows<{ value: { firstAt?: string } }>(
          `SELECT value FROM user_flags WHERE user_id = $1 AND key = 'games.share-extension-score'`,
          [player],
        )
      )[0]?.value.firstAt;
    const milestones = async () =>
      (
        await rows<{ key: string; reached_at: Date }>(
          `SELECT key, reached_at FROM user_milestones WHERE user_id = $1 ORDER BY key`,
          [player],
        )
      ).map((r) => `${r.key}@${new Date(r.reached_at).toISOString()}`);

    setMode("teach");
    await post(player, wordleId, { periodKey, scoreRaw: WORDLE, entrySource: "share_extension" });
    const row = await scoreRow(wordleId, player, periodKey);
    expect(row.entry_source).toBe("share_extension");
    // The marker is the stored row's own write time.
    expect(await firstShare()).toBe(new Date(row.updated_at).toISOString());
    const firstAt = await firstShare();
    const reached = await milestones();
    expect(reached.map((m) => m.split("@")[0])).toEqual([
      "first_game",
      "first_score",
      "first_share_extension_score",
    ]);
    expect(milestonePings()).toHaveLength(2); // first game, first score

    // The legacy path: an absent surface stores NULL; nothing else moves.
    setMode("legacy");
    await post(player, wordleId, { periodKey, scoreRaw: WORDLE });
    expect((await scoreRow(wordleId, player, periodKey)).entry_source).toBeNull();
    await post(player, wordleId, { periodKey: day(6), scoreRaw: WORDLE, entrySource: "paste" });
    expect((await scoreRow(wordleId, player, day(6))).entry_source).toBe("paste");
    await post(player, wordleId, { periodKey, scoreRaw: WORDLE, entrySource: "share_extension" });
    expect(await firstShare()).toBe(firstAt);
    expect(await milestones()).toEqual(reached);
    expect(milestonePings()).toHaveLength(2);
  });

  it("400s an unknown surface on either path", async () => {
    const player = await newPlayer();
    for (const mode of ["legacy", "teach"] as const) {
      setMode(mode);
      const res = await post(player, wordleId, {
        periodKey: day(6),
        scoreRaw: WORDLE,
        entrySource: "fax",
      });
      expect(res.status).toBe(400);
    }
  });
});

describe("My Games membership and retries", () => {
  it.each<Mode>(["legacy", "code", "teach"])(
    "%s: the first post adds the game once; a retried request changes nothing",
    async (mode) => {
      const player = await newPlayer();
      const gameId = await newGame();
      setMode(mode);
      const body = {
        periodKey: day(7),
        scoreRaw: krillion(81, 415),
        entrySource: "share_extension",
        note: "first try",
        previewSeen: true,
        ...(mode === "teach" ? { pick: scorePick } : {}),
      };
      const first = await post(player, gameId, body);
      expect(first.status).toBe(200);
      expect(first.body.added?.game.id).toBe(gameId);
      const stored = reading(await scoreRow(gameId, player, day(7)));
      const sideEffects = async () => ({
        games: await count(`user_games WHERE user_id = $1`, [player]),
        flags: await count(`user_flags WHERE user_id = $1`, [player]),
        milestones: await count(`user_milestones WHERE user_id = $1`, [player]),
      });
      const after = await sideEffects();
      expect(after).toEqual({ games: 1, flags: 1, milestones: 3 });
      const pings = milestonePings().length;

      // The client lost the response and sends the same request again.
      const retry = await post(player, gameId, body);
      expect(retry.status).toBe(200);
      expect(retry.body.added).toBeUndefined();
      expect(retry.body.score.scoreValue).toBe(first.body.score.scoreValue);
      expect(reading(await scoreRow(gameId, player, day(7)))).toEqual(stored);
      expect(await sideEffects()).toEqual(after);
      expect(milestonePings()).toHaveLength(pings);

      // Posting another day of a game already in My Games adds nothing either.
      const nextDay = await post(player, gameId, { ...body, periodKey: day(8) });
      expect(nextDay.body.added).toBeUndefined();
      expect(await count(`user_games WHERE user_id = $1`, [player])).toBe(1);
    },
  );

  it("concurrent duplicate posts store one row and one membership", async () => {
    const player = await newPlayer();
    const gameId = await newGame();
    setMode("teach");
    const body = { periodKey: day(9), scoreRaw: krillion(81, 415), pick: scorePick };
    const results = await Promise.all([post(player, gameId, body), post(player, gameId, body)]);
    for (const res of results) expect(res.status).toBe(200);
    expect(results.filter((res) => res.body.added).length).toBe(1);
    expect(await count(`game_scores WHERE user_id = $1`, [player])).toBe(1);
    expect(await count(`user_games WHERE user_id = $1`, [player])).toBe(1);
    expect(
      await count(`user_milestones WHERE user_id = $1 AND key = 'first_score'`, [player]),
    ).toBe(1);
  });
});
