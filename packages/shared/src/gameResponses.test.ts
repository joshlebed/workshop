// What the client makes of game responses that are not exactly today's: from
// servers older and newer than it, and with a broken row or value in them.
import { describe, expect, it } from "vitest";
import {
  applyScorePickResponseSchema,
  clearGameScoreResponseSchema,
  type GameStandingsEntry,
  gameDetailResponseSchema,
  gameLeaderboardResponseSchema,
  gamesResponseSchema,
  sendGameNudgeResponseSchema,
  upsertGameScoreResponseSchema,
} from "./games";
import { parseLeniently } from "./lenient";

const DAY = "2026-06-10";
const AT = "2026-06-10T12:00:00.000Z";

// `GET /v1/games` as the first Games server sent it (a5a4da5): no reactions,
// pictures, streaks, specs, capabilities or nudges.
const firstGame = {
  id: "game-1",
  url: "https://example.test/daily",
  normalizedUrl: "example.test/daily",
  title: "Example",
  iconUrl: null,
  gameKey: null,
  scoreDirection: "asc",
  createdAt: AT,
};
const firstEntry = {
  userId: "user-1",
  displayName: "Sam",
  scoreRaw: "Example 3/6",
  scoreValue: 3,
  rank: 1,
  updatedAt: AT,
};
const firstMyGame = {
  gameId: "game-1",
  position: 0,
  addedAt: AT,
  game: firstGame,
  standings: { periodKey: DAY, entries: [firstEntry], viewerHasPlayed: true },
};
const firstHome = { periodKey: DAY, games: [firstMyGame] };

/** That home with fields of its one game, board or row replaced. */
function home(
  change: { home?: object; game?: object; mine?: object; standings?: object; entry?: object } = {},
) {
  const entry = { ...firstEntry, ...change.entry };
  const standings = { ...firstMyGame.standings, entries: [entry], ...change.standings };
  const game = { ...firstGame, ...change.game };
  return {
    ...firstHome,
    games: [{ ...firstMyGame, game, standings, ...change.mine }],
    ...change.home,
  };
}

function read(body: unknown) {
  const { result, repairs } = parseLeniently(gamesResponseSchema, body);
  if (!result.success) throw result.error;
  const [mine] = result.data.games;
  return { data: result.data, mine, entry: mine?.standings.entries[0], repairs };
}

describe("an older server", () => {
  it("reads the first Games home, filling in what came later without a repair", () => {
    const { data, mine, entry, repairs } = read(firstHome);
    expect(repairs).toBe(0);
    expect(mine?.game).toEqual({ ...firstGame, scoreSpec: null, summarySpec: null });
    expect(mine?.standings.viewerStreak).toBe(0);
    expect(entry).toEqual({ ...firstEntry, avatarVersion: null, reactions: [] });
    // "Absent" still means "this server can't say", so no key appears.
    expect(Object.keys(data)).toEqual(["periodKey", "games"]);
    expect("recentScoreCount" in (mine ?? {})).toBe(false);
    expect("note" in (entry ?? {})).toBe(false);
  });

  it("reads the first board, and a detail without the friends who have the game", () => {
    const board = parseLeniently(gameLeaderboardResponseSchema, {
      gameId: "game-1",
      periodKey: DAY,
      entries: [firstEntry],
    });
    expect(board.result.data?.entries).toHaveLength(1);
    expect(board.repairs).toBe(0);
    const detail = parseLeniently(gameDetailResponseSchema, { game: firstGame, inLibrary: true });
    expect(detail.result.data?.friendsWithGame).toEqual([]);
    expect(detail.repairs).toBe(0);
  });

  it("reads 1.3.0-era pokes, before a hand could say it was a challenge", () => {
    const nudges = { limit: 3, remaining: 1, canSend: true };
    const { data, mine, repairs } = read(
      home({ home: { nudges }, mine: { nudgedUserIds: ["user-2"] } }),
    );
    expect(data.nudges).toEqual(nudges);
    expect(mine?.nudgedUserIds).toEqual(["user-2"]);
    expect("challengedUserIds" in (mine ?? {})).toBe(false);
    expect(repairs).toBe(0);
  });
});

describe("a newer server", () => {
  it("drops fields this client doesn't know, without a repair", () => {
    const { data, mine, entry, repairs } = read(
      home({ home: { season: 2 }, game: { theme: {} }, entry: { medal: "gold" } }),
    );
    expect(repairs).toBe(0);
    for (const part of [data, mine?.game, entry]) {
      expect(JSON.stringify(part)).not.toMatch(/season|theme|medal/);
    }
  });

  it("reads each unknown enum value as its neutral one and keeps the row", () => {
    const { mine, entry, repairs } = read(
      home({
        game: { scoreDirection: "closest", scoreUnit: "metres" },
        entry: { parseStatus: "partial", scoreSource: "voted" },
      }),
    );
    expect(mine?.game).toMatchObject({ scoreDirection: "desc", title: "Example" });
    expect(mine?.game.scoreUnit).toBeUndefined();
    expect(entry).toMatchObject({ scoreRaw: "Example 3/6", scoreValue: 3, rank: 1 });
    expect(entry?.parseStatus).toBeUndefined();
    expect(entry?.scoreSource).toBeUndefined();
    expect(repairs).toBe(4);
  });

  it("keeps a spec with a rule kind it doesn't know: the interpreter skips that rule", () => {
    const scoreSpec = { rules: [{ kind: "median", of: 3 }] };
    expect(read(home({ game: { scoreSpec } })).mine?.game.scoreSpec).toEqual(scoreSpec);
    const broken = read(home({ game: { scoreSpec: { rules: "none" } } }));
    expect(broken.mine?.game.scoreSpec).toBeNull();
    expect(broken.repairs).toBe(1);
  });
});

describe("a broken row or value", () => {
  it("costs one game, not the home", () => {
    const { data, repairs } = read({
      ...firstHome,
      games: [{ ...firstMyGame, game: null }, firstMyGame, 7],
    });
    expect(data.games.map((g) => g.gameId)).toEqual(["game-1"]);
    expect(repairs).toBe(2);
  });

  it("costs one score, not its game", () => {
    const { mine } = read(
      home({ standings: { entries: [{ ...firstEntry, userId: null }, firstEntry] } }),
    );
    expect(mine?.standings.entries).toHaveLength(1);
  });

  it.each<[keyof GameStandingsEntry, unknown, unknown]>([
    ["displayName", 4, null],
    ["scoreValue", "3", null],
    ["rank", "first", null],
    ["reactions", null, []],
    ["note", 5, undefined],
    ["commentCount", "2", undefined],
    ["inviteId", "../../users/me", undefined],
    ["playedWith", "Sam", undefined],
  ])("costs only %s when that is what's wrong", (field, value, fallback) => {
    const { entry, repairs } = read(home({ entry: { [field]: value } }));
    expect(entry?.[field]).toEqual(fallback);
    expect(entry).toMatchObject({ userId: "user-1", scoreRaw: "Example 3/6" });
    expect(repairs).toBe(1);
  });

  it("never turns an unreadable allowance into an unlimited one", () => {
    const { data } = read(home({ home: { nudges: { limit: "3", remaining: 1, canSend: true } } }));
    expect(data.nudges).toBeUndefined();
  });

  it.each([
    ["a readable game in the home", gamesResponseSchema, { ...firstHome, games: [{}, null] }],
    [
      "a readable row on a board",
      gameLeaderboardResponseSchema,
      { gameId: "g", periodKey: DAY, entries: [{}] },
    ],
    ["the home's list", gamesResponseSchema, { periodKey: DAY, games: {} }],
    ["the detail's game", gameDetailResponseSchema, { game: {}, inLibrary: true }],
    ["an object at all", gamesResponseSchema, "<html>"],
  ])("fails, so the screen says it could not load, without %s", (_label, schema, body) => {
    expect(parseLeniently(schema, body).result.success).toBe(false);
  });

  it("still reads an empty library and an empty board", () => {
    expect(read({ periodKey: DAY, games: [] }).data.games).toEqual([]);
    const board = { gameId: "g", periodKey: DAY, entries: [] };
    expect(gameLeaderboardResponseSchema.parse(board)).toEqual(board);
  });
});

describe("writes", () => {
  // `PUT /v1/games/:id/scores` as the first server answered it.
  const score = {
    gameId: "game-1",
    userId: "user-1",
    periodKey: DAY,
    scoreValue: 3,
    scoreRaw: "Example 3/6",
    createdAt: AT,
    updatedAt: AT,
  };

  it("reads a post and a clear from the first server", () => {
    const posted = parseLeniently(upsertGameScoreResponseSchema, { score });
    // Exactly that: an absent note tells the client to keep the one it shows.
    expect(posted).toMatchObject({ repairs: 0, result: { data: { score } } });
    expect(Object.keys(posted.result.data?.score ?? {}).sort()).toEqual(Object.keys(score).sort());
    expect(clearGameScoreResponseSchema.parse({ ok: true })).toEqual({ ok: true });
  });

  it.each([
    ["standings", { periodKey: DAY }],
    ["added", { game: firstGame }],
    ["teach", { eligible: "yes", suggestedDirection: null }],
    ["check", 1],
  ])("still reports a saved post when %s can't be read", (field, value) => {
    const { result, repairs } = parseLeniently(upsertGameScoreResponseSchema, {
      score,
      [field]: value,
    });
    expect(result.data).toEqual({ score, [field]: undefined });
    expect(repairs).toBe(1);
  });

  it("offers no teach after a pick whose hint can't be read", () => {
    const picked = applyScorePickResponseSchema.parse({ score, teach: null });
    expect(picked.teach.eligible).toBe(false);
  });

  it("fails without the score, or without the revision the next post names", () => {
    for (const body of [{}, { score: { ...score, updatedAt: null } }]) {
      expect(upsertGameScoreResponseSchema.safeParse(body).success).toBe(false);
    }
  });

  it("reads a send whose kind it doesn't know as one without a kind", () => {
    const nudges = {
      limit: null,
      remaining: null,
      nudgedUserIds: ["user-2"],
      reachableUserIds: [],
      canSend: true,
    };
    expect(sendGameNudgeResponseSchema.parse({ nudges, kind: "cheer" })).toEqual({
      nudges,
      kind: undefined,
    });
  });
});
