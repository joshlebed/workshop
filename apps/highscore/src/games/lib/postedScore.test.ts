import { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  GameLeaderboardResponse,
  GameNudgeState,
  GameScore,
  GamesResponse,
  MyGame,
} from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import { applyPostedScore, writeBoardStandings } from "./postedScore";

const viewer = { id: "me", displayName: "Josh" };
const score = (over: Partial<GameScore> = {}): GameScore => ({
  gameId: "g1",
  userId: "me",
  periodKey: "2026-10-25",
  scoreValue: 944,
  scoreRaw: "GeoSports 944 / 1,000",
  parseStatus: "score",
  scoreSummary: "944 / 1,000",
  createdAt: "2026-10-25T10:00:00Z",
  updatedAt: "2026-10-25T10:00:00Z",
  ...over,
});
const myGame = (gameId: string, entries: MyGame["standings"]["entries"]): MyGame => ({
  gameId,
  position: 0,
  addedAt: "2026-10-01T00:00:00Z",
  game: {
    id: gameId,
    title: gameId,
    url: `https://${gameId}.example`,
    iconUrl: null,
    scoreDirection: "desc",
  } as MyGame["game"],
  standings: { periodKey: "2026-10-25", entries, viewerHasPlayed: false, viewerStreak: 0 },
});
const friend = {
  userId: "alex",
  displayName: "Alex",
  avatarVersion: null,
  scoreRaw: "GeoSports 800 / 1,000",
  scoreValue: 800,
  rank: 1,
  updatedAt: "2026-10-25T09:00:00Z",
  reactions: [],
};
const list = (games: MyGame[]): GamesResponse => ({
  periodKey: "2026-10-25",
  games,
  capabilities: { recognition: true, codeParsing: true, teach: true },
});

describe("applyPostedScore", () => {
  it("adds the viewer's row to the game on a first post of the day", () => {
    const data = list([myGame("g1", [friend]), myGame("g2", [])]);
    const out = applyPostedScore(data, score(), viewer);
    const g1 = out?.games[0]?.standings;
    expect(g1?.viewerHasPlayed).toBe(true);
    expect(g1?.entries.map((e) => e.userId)).toEqual(["me", "alex"]);
    expect(g1?.entries[0]).toMatchObject({
      displayName: "Josh",
      scoreValue: 944,
      scoreRaw: "GeoSports 944 / 1,000",
      parseStatus: "score",
      scoreSummary: "944 / 1,000",
      rank: 1,
      reactions: [],
    });
    expect(out?.games[1]).toBe(data.games[1]);
  });

  it("re-ranks an edit while keeping the viewer's reactions", () => {
    const mine = {
      ...friend,
      userId: "me",
      displayName: "Josh",
      rank: 2,
      reactions: [
        {
          emoji: "🔥",
          count: 1,
          reactors: [{ userId: "alex", displayName: "Alex" }],
          viewerReacted: false,
        },
      ],
    };
    const out = applyPostedScore(
      list([myGame("g1", [friend, mine])]),
      score({ scoreValue: 999 }),
      viewer,
    );
    const entries = out?.games[0]?.standings.entries ?? [];
    expect(entries.map((e) => e.userId)).toEqual(["me", "alex"]);
    expect(entries[0]).toMatchObject({ scoreValue: 999, rank: 1 });
    expect(entries[0]?.reactions).toHaveLength(1);
  });

  it("takes the server's standings for the game outright when the post returned them", () => {
    const serverMine = { ...friend, userId: "me", displayName: "Josh", scoreValue: 944, rank: 1 };
    const standings = {
      periodKey: "2026-10-25",
      entries: [serverMine, { ...friend, rank: 2 }],
      viewerHasPlayed: true,
      viewerStreak: 3,
    };
    const out = applyPostedScore(list([myGame("g1", [friend])]), score(), viewer, standings);
    expect(out?.games[0]?.standings).toBe(standings);
    // Another day's block is not this day's: the row patch applies instead.
    const stale = applyPostedScore(list([myGame("g1", [friend])]), score(), viewer, {
      ...standings,
      periodKey: "2026-10-24",
    });
    expect(stale?.games[0]?.standings.entries.map((e) => e.userId)).toEqual(["me", "alex"]);
    expect(stale?.games[0]?.standings.viewerStreak).toBe(1);
  });

  it("leaves the list alone when the game is not in it, or the day differs, or there is no list", () => {
    const data = list([myGame("g2", [])]);
    expect(applyPostedScore(data, score(), viewer)).toBe(data);
    expect(applyPostedScore(data, score({ gameId: "g2", periodKey: "2026-10-24" }), viewer)).toBe(
      data,
    );
    expect(applyPostedScore(undefined, score(), viewer)).toBeUndefined();
  });

  it("does not carry a legacy score's absent code fields as explicit undefineds", () => {
    const legacy = score();
    delete legacy.parseStatus;
    delete legacy.scoreSummary;
    const out = applyPostedScore(list([myGame("g1", [])]), legacy, viewer);
    const entry = out?.games[0]?.standings.entries[0];
    expect(entry && "parseStatus" in entry).toBe(false);
  });

  it("keeps the viewer's note through a re-post, and takes the server's when it sends one", () => {
    const mine = { ...friend, userId: "me", note: "no hints" };
    const data = list([myGame("g1", [mine])]);
    // An older server sends no `note`: the cached one stays.
    expect(applyPostedScore(data, score(), viewer)?.games[0]?.standings.entries[0]?.note).toBe(
      "no hints",
    );
    expect(
      applyPostedScore(data, score({ note: "together" }), viewer)?.games[0]?.standings.entries[0]
        ?.note,
    ).toBe("together");
  });
});

describe("writeBoardStandings", () => {
  const nudges: GameNudgeState = {
    limit: 15,
    remaining: 15,
    nudgedUserIds: [],
    reachableUserIds: ["alex"],
    canSend: true,
  };
  const key = queryKeys.games.leaderboard("g1", "2026-10-25");
  const mine = { ...friend, userId: "me", displayName: "Josh", scoreValue: 944, rank: 1 };
  const standings = (entries: (typeof friend)[], viewerHasPlayed: boolean) => ({
    periodKey: "2026-10-25",
    entries,
    viewerHasPlayed,
    viewerStreak: 0,
  });

  it("puts a post on the cached board and keeps its pokes", () => {
    const qc = new QueryClient();
    qc.setQueryData(key, { gameId: "g1", periodKey: "2026-10-25", entries: [friend], nudges });
    writeBoardStandings(qc, "g1", standings([mine, { ...friend, rank: 2 }], true));
    const board = qc.getQueryData<GameLeaderboardResponse>(key);
    expect(board?.entries.map((e) => [e.userId, e.rank])).toEqual([
      ["me", 1],
      ["alex", 2],
    ]);
    expect(board?.nudges).toEqual(nudges);
  });

  it("takes a cleared score off the board, and its pokes with it", () => {
    const qc = new QueryClient();
    qc.setQueryData(key, {
      gameId: "g1",
      periodKey: "2026-10-25",
      entries: [mine, { ...friend, rank: 2 }],
      nudges,
    });
    writeBoardStandings(qc, "g1", standings([friend], false));
    const board = qc.getQueryData<GameLeaderboardResponse>(key);
    expect(board?.entries.map((e) => [e.userId, e.rank])).toEqual([["alex", 1]]);
    expect(board?.nudges).toBeUndefined();
  });

  it("leaves an uncached board alone", () => {
    const qc = new QueryClient();
    writeBoardStandings(qc, "g1", standings([mine], true));
    expect(qc.getQueryData(key)).toBeUndefined();
  });
});

describe("writeBoardStandings and the day's global best", () => {
  const board = (globalBest?: GameLeaderboardResponse["globalBest"]) =>
    ({
      game: { id: "g1" },
      periodKey: "2026-10-25",
      entries: [friend],
      ...(globalBest ? { globalBest } : {}),
    }) as unknown as GameLeaderboardResponse;
  const key = (day: string) => queryKeys.games.leaderboard("g1", day);
  const standings = {
    periodKey: "2026-10-25",
    entries: [],
    viewerHasPlayed: false,
    viewerStreak: 0,
  };
  const before = { scoreValue: 944, sharing: true, scoreShared: true };

  it("replaces it on the written day only", () => {
    const client = new QueryClient();
    client.setQueryData(key("2026-10-25"), board(before));
    client.setQueryData(key("2026-10-24"), board(before));
    const after = { scoreValue: null, sharing: true, scoreShared: false };
    writeBoardStandings(client, "g1", standings, after);
    const read = (day: string) =>
      client.getQueryData<GameLeaderboardResponse>(key(day))?.globalBest;
    expect(read("2026-10-25")).toEqual(after);
    expect(read("2026-10-24")).toEqual(before);
  });

  it("adds nothing when an older server sends none", () => {
    const client = new QueryClient();
    client.setQueryData(key("2026-10-25"), board());
    writeBoardStandings(client, "g1", standings);
    expect(client.getQueryData(key("2026-10-25"))).not.toHaveProperty("globalBest");
  });
});
