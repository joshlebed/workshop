// The optimistic-send contract, driven through a real QueryClient: the cache
// only ever holds what the server said, and what a screen shows is that plus
// the sends still out.
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { ApiError } from "@workshop/api-client/apiError";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  ChallengeCandidatesResponse,
  GameLeaderboardResponse,
  GamesResponse,
  SendGameNudgeResponse,
} from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  type NudgeSend,
  nudgeMutationOptions,
  pendingNudgeSends,
  withPendingNudgesOnBoard,
  withPendingNudgesOnGames,
  withPendingNudgesOnMenu,
} from "./pendingNudges";
import { challengeCandidatesKey } from "./pokesQueries";

const DAY = "2026-12-08";
const settle = () => new Promise((r) => setTimeout(r, 0));

const games = (nudged: string[] = [], remaining: number | null = 15): GamesResponse =>
  ({
    periodKey: DAY,
    games: [
      { gameId: "g1", nudgedUserIds: nudged },
      { gameId: "g2", nudgedUserIds: [] },
    ],
    nudges: { limit: remaining === null ? null : 15, remaining, canSend: true },
  }) as unknown as GamesResponse;

const board = (nudged: string[] = [], remaining = 15): GameLeaderboardResponse =>
  ({
    gameId: "g1",
    periodKey: DAY,
    entries: [],
    nudges: { limit: 15, remaining, nudgedUserIds: nudged, reachableUserIds: [], canSend: true },
  }) as unknown as GameLeaderboardResponse;

const menu = (challenged: string[] = [], remaining = 15): ChallengeCandidatesResponse => ({
  gameId: "g1",
  periodKey: DAY,
  withGame: [
    { id: "a", displayName: "A", avatarVersion: null, challenged: challenged.includes("a") },
  ],
  withoutGame: [
    { id: "b", displayName: "B", avatarVersion: null, challenged: challenged.includes("b") },
  ],
  allowance: { limit: 15, remaining, canSend: true },
});

const send = (userId: string, over: Partial<NudgeSend> = {}): NudgeSend => ({
  gameId: "g1",
  periodKey: DAY,
  userId,
  kind: "poke",
  ...over,
});

const answer = (remaining: number, kind: "poke" | "challenge" = "poke") =>
  ({ nudges: { limit: 15, remaining }, kind }) as unknown as SendGameNudgeResponse;

const refusal = (reason: string) => new ApiError("CONFLICT" as never, reason, 409, { reason });

/** A client with the three caches filled and a request each test settles by hand. */
function setup() {
  const qc = new QueryClient();
  const keys = {
    games: queryKeys.games.mine(DAY),
    board: queryKeys.games.leaderboard("g1", DAY),
    menu: challengeCandidatesKey("g1", DAY),
  };
  qc.setQueryData(keys.games, games());
  qc.setQueryData(keys.board, board());
  qc.setQueryData(keys.menu, menu());
  const requests = new Map<
    string,
    { resolve: (r: SendGameNudgeResponse) => void; reject: (e: unknown) => void }
  >();
  const observer = () =>
    new MutationObserver(
      qc,
      nudgeMutationOptions(
        qc,
        (s) => new Promise((resolve, reject) => requests.set(s.userId, { resolve, reject })),
      ),
    );
  const start = (s: NudgeSend) => {
    const done = observer()
      .mutate(s)
      .then(
        () => "sent" as const,
        () => "failed" as const,
      );
    return done;
  };
  const shown = () => {
    const pending = pendingNudgeSends(qc);
    return {
      games: withPendingNudgesOnGames(qc.getQueryData<GamesResponse>(keys.games)!, pending),
      board: withPendingNudgesOnBoard(
        qc.getQueryData<GameLeaderboardResponse>(keys.board)!,
        pending,
      ),
      menu: withPendingNudgesOnMenu(
        qc.getQueryData<ChallengeCandidatesResponse>(keys.menu)!,
        pending,
      ),
    };
  };
  return { qc, keys, requests, start, shown };
}

describe("a send while its request is out", () => {
  it("shows as sent on every surface, and the cache still holds only the server's data", async () => {
    const t = setup();
    const before = t.qc.getQueryData(t.keys.games);
    void t.start(send("a", { kind: "challenge" }));
    await settle();

    const { games: g, board: b, menu: m } = t.shown();
    expect(g.games[0]?.nudgedUserIds).toEqual(["a"]);
    expect(g.games[0]?.challengedUserIds).toEqual(["a"]);
    expect(g.games[1]?.nudgedUserIds).toEqual([]);
    expect(g.nudges?.remaining).toBe(14);
    expect(b.nudges).toMatchObject({
      remaining: 14,
      nudgedUserIds: ["a"],
      challengedUserIds: ["a"],
    });
    expect(m.withGame[0]?.challenged).toBe(true);
    expect(m.withoutGame[0]?.challenged).toBe(false);
    expect(m.allowance.remaining).toBe(14);
    expect(t.qc.getQueryData(t.keys.games)).toBe(before);
  });

  it("survives a refetch that predates it", async () => {
    const t = setup();
    void t.start(send("a"));
    await settle();
    // A poll that left before the tap lands now.
    t.qc.setQueryData(t.keys.games, games([], 15));
    t.qc.setQueryData(t.keys.board, board([], 15));
    expect(t.shown().games.games[0]?.nudgedUserIds).toEqual(["a"]);
    expect(t.shown().board.nudges).toMatchObject({ remaining: 14, nudgedUserIds: ["a"] });
  });

  it("is not counted twice when a refetch already includes it", async () => {
    const t = setup();
    void t.start(send("a"));
    await settle();
    // The server stored the send; a read made after that lands before the answer.
    t.qc.setQueryData(t.keys.games, games(["a"], 14));
    t.qc.setQueryData(t.keys.board, board(["a"], 14));
    t.qc.setQueryData(t.keys.menu, menu(["a"], 14));
    const { games: g, board: b, menu: m } = t.shown();
    expect(g.nudges?.remaining).toBe(14);
    expect(g.games[0]?.nudgedUserIds).toEqual(["a"]);
    expect(b.nudges?.remaining).toBe(14);
    expect(m.allowance.remaining).toBe(14);
  });

  it("spends from the allowance on a surface that cannot show it, and never below zero", () => {
    const elsewhere = send("a", { gameId: "other", periodKey: "2026-12-07" });
    expect(withPendingNudgesOnGames(games([], 1), [elsewhere, send("b")]).nudges?.remaining).toBe(
      0,
    );
    expect(withPendingNudgesOnBoard(board([], 5), [elsewhere]).nudges).toMatchObject({
      remaining: 4,
      nudgedUserIds: [],
    });
    expect(withPendingNudgesOnGames(games([], null), [send("a")]).nudges?.remaining).toBeNull();
  });

  it("returns the same data when nothing is out", () => {
    const g = games();
    expect(withPendingNudgesOnGames(g, [])).toBe(g);
  });
});

describe("a send that succeeds", () => {
  it("leaves the server's answer in the cache, with the server's kind and numbers", async () => {
    const t = setup();
    // Guessed a challenge from the menu; the friend had posted, so it was a poke.
    const done = t.start(send("a", { kind: "challenge" }));
    await settle();
    t.requests.get("a")?.resolve(answer(9, "poke"));
    expect(await done).toBe("sent");

    expect(pendingNudgeSends(t.qc)).toEqual([]);
    const g = t.qc.getQueryData<GamesResponse>(t.keys.games);
    expect(g?.games[0]?.nudgedUserIds).toEqual(["a"]);
    expect(g?.games[0]?.challengedUserIds).toBeUndefined();
    expect(g?.nudges?.remaining).toBe(9);
    expect(t.qc.getQueryData<GameLeaderboardResponse>(t.keys.board)?.nudges).toMatchObject({
      remaining: 9,
      nudgedUserIds: ["a"],
    });
    expect(t.shown().menu.withGame[0]?.challenged).toBe(true);
  });
});

describe("a send that fails", () => {
  it("is simply gone: no cache was written, so there is nothing to undo", async () => {
    const t = setup();
    const before = {
      games: t.qc.getQueryData(t.keys.games),
      board: t.qc.getQueryData(t.keys.board),
      menu: t.qc.getQueryData(t.keys.menu),
    };
    const done = t.start(send("a"));
    await settle();
    t.requests.get("a")?.reject(new TypeError("Network request failed"));
    expect(await done).toBe("failed");

    expect(pendingNudgeSends(t.qc)).toEqual([]);
    expect(t.qc.getQueryData(t.keys.games)).toBe(before.games);
    expect(t.qc.getQueryData(t.keys.board)).toBe(before.board);
    expect(t.qc.getQueryData(t.keys.menu)).toBe(before.menu);
    expect(t.shown().board.nudges).toMatchObject({ remaining: 15, nudgedUserIds: [] });
  });

  it("leaves a second send made meanwhile alone", async () => {
    const t = setup();
    const first = t.start(send("a"));
    void t.start(send("b"));
    await settle();
    expect(t.shown().board.nudges).toMatchObject({ remaining: 13, nudgedUserIds: ["a", "b"] });
    t.requests.get("a")?.reject(refusal("daily_limit"));
    await first;
    expect(t.shown().board.nudges).toMatchObject({ remaining: 14, nudgedUserIds: ["b"] });
  });

  it("keeps the hand lit when the server says it was already sent", async () => {
    const t = setup();
    const done = t.start(send("a"));
    await settle();
    t.requests.get("a")?.reject(refusal("already_nudged"));
    await done;
    expect(t.qc.getQueryData<GameLeaderboardResponse>(t.keys.board)?.nudges).toMatchObject({
      remaining: 15,
      nudgedUserIds: ["a"],
    });
  });

  it("fails at once offline instead of waiting for the network", () => {
    expect(nudgeMutationOptions(new QueryClient(), async () => answer(1)).networkMode).toBe(
      "always",
    );
  });
});
