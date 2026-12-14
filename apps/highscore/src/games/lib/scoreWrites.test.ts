import { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  GameLeaderboardResponse,
  GamesResponse,
  MyGame,
  UpsertGameScoreResponse,
} from "@workshop/shared/games";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addGame, clearGameScore, setScoreNote, upsertGameScore } from "../api/games";
import { applyScorePick } from "../api/teach";
import {
  currentWrite,
  PENDING_SCORES,
  type PendingScore,
  pendingAdditions,
  withPendingScoresOnBoard,
  withPendingScoresOnGames,
} from "./pendingScores";
import {
  executeWrite,
  matchScoreScope,
  PartialMoveError,
  pendingConflict,
  scoreAcknowledgement,
} from "./scoreWrites";

vi.mock("../api/games", () => ({
  upsertGameScore: vi.fn(),
  clearGameScore: vi.fn(),
  addGame: vi.fn(),
  setScoreNote: vi.fn(),
  setGameScoreSpec: vi.fn(),
}));
vi.mock("../api/teach", () => ({ applyScorePick: vi.fn() }));
const viewer = { id: "me", displayName: "Jo" };
const periodKey = "2026-12-10";
const timestamp = `${periodKey}T14:00:00Z`;
const mine = queryKeys.games.mine(periodKey);
const board = queryKeys.games.leaderboard("a", periodKey);
const friend = {
  userId: "alex",
  displayName: "Alex",
  avatarVersion: null,
  scoreRaw: "10",
  scoreValue: 10,
  rank: 1,
  reactions: [],
  updatedAt: timestamp,
};
function game(id: string): MyGame {
  return {
    gameId: id,
    position: null,
    addedAt: timestamp,
    game: {
      id,
      title: id,
      url: `https://${id}.example`,
      normalizedUrl: `${id}.example`,
      scoreSpec: null,
      scoreDirection: "desc",
      gameKey: null,
      summarySpec: null,
      createdAt: timestamp,
      iconUrl: null,
    },
    standings: { periodKey, entries: [friend], viewerHasPlayed: false, viewerStreak: 4 },
  };
}
function post(value: number, gameId = "a") {
  return {
    kind: "post",
    title: gameId,
    gameId,
    periodKey,
    viewer,
    timestamp,
    scoreRaw: `Result ${value}`,
    extras: { body: { previewSeen: true }, scoreDirection: null, reading: { value, loss: false } },
  } satisfies PendingScore;
}
function answer(value: number, gameId = "a"): UpsertGameScoreResponse {
  const score = {
    userId: "me",
    gameId,
    periodKey,
    scoreValue: value,
    scoreRaw: `Result ${value}`,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  return {
    score,
    standings: {
      periodKey,
      entries: [
        { ...friend, ...score, displayName: "Jo", rank: 1 },
        { ...friend, rank: 2 },
      ],
      viewerHasPlayed: true,
      viewerStreak: 5,
    },
  };
}

let client: QueryClient;
const pending = () =>
  client
    .getMutationCache()
    .findAll(PENDING_SCORES)
    .map((m) => m.state.variables as PendingScore);
const list = () => client.getQueryData<GamesResponse>(mine) as GamesResponse;
const visible = () => withPendingScoresOnGames(list(), pending()).games.map((g) => g.standings);
const rows = () =>
  withPendingScoresOnBoard(
    client.getQueryData<GameLeaderboardResponse>(board) as GameLeaderboardResponse,
    game("a").game,
    pending(),
  ).entries;
const send = (write: PendingScore) => executeWrite(client, write, "token");

beforeEach(() => {
  client = new QueryClient();
  client.setQueryData(mine, { periodKey, games: [game("a"), game("b")] });
  client.setQueryData(board, { gameId: "a", periodKey, entries: [friend] });
});
afterEach(() => {
  client.clear();
  vi.resetAllMocks();
});

describe("score writes from any screen", () => {
  it("shows ties, notes and played status on both surfaces without mutating cached data, then accepts server rank", async () => {
    const request = Promise.withResolvers<UpsertGameScoreResponse>();
    vi.mocked(upsertGameScore).mockReturnValue(request.promise);
    const write = { ...post(10), note: "No hints", entrySource: "share_extension" as const };
    const done = send(write);
    expect(pendingConflict(client, write)).toBe("duplicate");
    expect(visible()[0]).toMatchObject({
      viewerStreak: 5,
      viewerHasPlayed: true,
      entries: [{ rank: 1 }, { rank: 1, note: "No hints" }],
    });
    expect(rows()).toEqual(visible()[0]?.entries);
    expect(list().games[0]?.standings.entries).toEqual([friend]);
    request.resolve(answer(12));
    await done;
    expect(upsertGameScore).toHaveBeenCalledExactlyOnceWith(
      "a",
      {
        periodKey,
        scoreRaw: "Result 10",
        previewSeen: true,
        note: "No hints",
        entrySource: "share_extension",
      },
      "token",
    );
    expect(pending()).toEqual([]);
    expect(rows()[0]?.scoreValue).toBe(12);
    expect(visible()[0]).toEqual(answer(12).standings);
  });

  it("rolls back only the failed edit, keeping a fresh poll and another game's success", async () => {
    const error = Promise.withResolvers<UpsertGameScoreResponse>();
    vi.mocked(upsertGameScore)
      .mockReturnValueOnce(error.promise)
      .mockResolvedValueOnce(answer(88, "b"));
    const failed = send(post(4));
    await send(post(88, "b"));
    const fresh = game("a");
    fresh.standings.entries = [
      { ...friend, scoreValue: 32 },
      { ...friend, userId: "me", scoreValue: 9, note: "original" },
    ];
    fresh.standings.viewerHasPlayed = true;
    client.setQueryData(mine, { periodKey, games: [fresh, ...list().games.slice(1)] });
    expect(visible()[0]?.entries[1]).toMatchObject({ scoreValue: 4, note: "original" });
    error.reject(new Error("offline"));
    await expect(failed).rejects.toThrow("offline");
    expect(visible()[0]).toEqual(fresh.standings);
    expect(visible()[1]).toEqual(answer(88, "b").standings);
  });

  it("serializes rapid edits in tap order and restores the first confirmed value if the last fails", async () => {
    const first = Promise.withResolvers<UpsertGameScoreResponse>();
    const second = Promise.withResolvers<UpsertGameScoreResponse>();
    vi.mocked(upsertGameScore)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const a = post(21);
    const one = send(a);
    const two = send(post(32));
    await vi.waitFor(() => expect(upsertGameScore).toHaveBeenCalledTimes(1));
    expect(pendingConflict(client, a)).toBeNull();
    expect(currentWrite(client, a)).toBe(false);
    expect(rows()[0]?.scoreValue).toBe(32);
    first.resolve(answer(21));
    await one;
    expect(rows()[0]?.scoreValue).toBe(32);
    second.reject(new Error("refused"));
    await expect(two).rejects.toThrow("refused");
    expect(rows()[0]?.scoreValue).toBe(21);
  });

  it("keeps the corrected rank through a score-only response and an independent note edit", async () => {
    const write = {
      ...post(9),
      kind: "fix" as const,
      extras: {
        scoreDirection: null,
        body: { pick: { kind: "no_result" as const } },
        reading: { value: null, loss: true },
      },
    };
    vi.mocked(applyScorePick).mockResolvedValue({
      score: { ...answer(9).score, scoreValue: null, parseStatus: "no_result" },
      teach: { eligible: false, needsDirection: false, suggestedDirection: null },
    });
    vi.mocked(setScoreNote).mockResolvedValue({ note: "late" });
    const correction = send(write);
    const note = send({
      kind: "note",
      gameId: "a",
      title: "a",
      periodKey,
      viewer,
      timestamp,
      note: "late",
    });
    expect(currentWrite(client, write)).toBe(true);
    expect(rows()[1]).toMatchObject({ rank: 2, note: "late" });
    await Promise.all([correction, note]);
    expect(rows()[1]).toMatchObject({ rank: 2, note: "late" });
    expect(visible()[0]?.entries).toEqual(rows());
  });

  it("keeps a historical pick off today and ranks a loss below all scores", async () => {
    const past = "2026-12-09";
    const write = {
      ...post(9),
      kind: "fix" as const,
      periodKey: past,
      extras: {
        scoreDirection: null,
        body: { pick: { kind: "no_result" as const } },
        reading: { value: null, loss: true },
      },
    };
    vi.mocked(applyScorePick).mockRejectedValue(new Error("refused"));
    const done = send(write);
    const yesterday = withPendingScoresOnBoard(
      { gameId: "a", periodKey: past, entries: [friend] },
      game("a").game,
      pending(),
    );
    expect(yesterday.entries[1]).toMatchObject({
      scoreValue: null,
      rank: 2,
      parseStatus: "no_result",
      scoreSource: "picked",
    });
    expect(rows()).toEqual([friend]);
    await expect(done).rejects.toThrow("refused");
    expect(applyScorePick).toHaveBeenCalledWith("a", past, write.extras.body, "token");
    expect(upsertGameScore).not.toHaveBeenCalled();
  });

  it("shows the URL-only share before add, then adopts the membership without a duplicate", async () => {
    const next = game("c");
    vi.mocked(addGame).mockResolvedValue({ game: next.game, userGame: next });
    vi.mocked(upsertGameScore).mockResolvedValue(answer(30, "c"));
    const done = send({ ...post(30), gameId: null, url: next.game.url });
    expect(pendingAdditions([], periodKey, pending())[0]?.entry.scoreValue).toBe(30);
    client.setQueryData(mine, { periodKey, games: [next] });
    expect(pendingAdditions([next], periodKey, pending())).toEqual([]);
    expect(visible()[0]?.viewerHasPlayed).toBe(true);
    await done;
    expect(visible()[0]).toEqual(answer(30, "c").standings);
  });

  it("renders a new time game in seconds without reading the date as a score", () => {
    const write = {
      kind: "post",
      viewer,
      periodKey,
      timestamp,
      title: "NYT Mini",
      url: "https://www.nytimes.com/crosswords/game/mini",
      gameId: null,
      scoreRaw: "I solved the 12/14/2026 New York Times Mini Crossword in 0:42!",
    } satisfies PendingScore;
    expect(pendingAdditions([], periodKey, [write])[0]).toMatchObject({
      unit: "seconds",
      entry: { scoreValue: 42 },
    });
  });

  it("keeps a confirmed auto-add even before the next list fetch", async () => {
    const next = game("c");
    vi.mocked(upsertGameScore).mockResolvedValue({
      ...answer(18, "c"),
      added: { game: next.game, userGame: next },
    });
    await send(post(18, "c"));
    expect(list().games[2]?.standings).toEqual(answer(18, "c").standings);
    expect(pendingAdditions(list().games, periodKey, pending())).toEqual([]);
  });

  it("orders the first URL-only share with a subsequent edit by ID", async () => {
    const next = game("c");
    const first = Promise.withResolvers<UpsertGameScoreResponse>();
    vi.mocked(addGame).mockResolvedValue({ game: next.game, userGame: next });
    vi.mocked(upsertGameScore)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(answer(22, "c"));
    const share = { ...post(11), gameId: null, url: next.game.url };
    const one = send(share);
    client.setQueryData(mine, { periodKey, games: [next] });
    const two = send(matchScoreScope(client, post(22, "c")));
    expect(currentWrite(client, share)).toBe(false);
    await vi.waitFor(() => expect(upsertGameScore).toHaveBeenCalledTimes(1));
    expect(visible()[0]?.entries[0]?.scoreValue).toBe(22);
    first.resolve(answer(11, "c"));
    await Promise.all([one, two]);
    expect(visible()[0]?.entries[0]?.scoreValue).toBe(22);
  });

  it("never clears the source if a move fails, and keeps both results if only the delete fails", async () => {
    vi.mocked(upsertGameScore)
      .mockResolvedValueOnce(answer(42))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(answer(42, "b"));
    await send(post(42));
    const move = { ...post(42, "b"), moveFrom: "a" };
    const first = send(move);
    expect(visible().map((s) => s.viewerHasPlayed)).toEqual([false, true]);
    expect(pendingConflict(client, post(55))).toBe("moving");
    await expect(first).rejects.toThrow("offline");
    expect(clearGameScore).not.toHaveBeenCalled();
    vi.mocked(clearGameScore).mockRejectedValue(new Error("offline"));
    await expect(send({ ...move })).rejects.toBeInstanceOf(PartialMoveError);
    expect(visible().map((s) => s.viewerHasPlayed)).toEqual([true, true]);
  });

  it("keeps note-only edits separate and rolls back a failed clear", async () => {
    vi.mocked(upsertGameScore).mockResolvedValue(answer(55));
    await send(post(55));
    vi.mocked(setScoreNote).mockResolvedValue({ note: "new" });
    const target = { gameId: "a", title: "a", viewer, periodKey, timestamp };
    const note = send({ ...target, kind: "note", note: "new" });
    expect(rows()[0]).toMatchObject({ note: "new", scoreValue: 55, updatedAt: timestamp });
    await note;
    vi.mocked(clearGameScore).mockRejectedValue(new Error("offline"));
    const clear = send({ ...target, kind: "clear" });
    expect(rows()).toHaveLength(1);
    await expect(clear).rejects.toThrow("offline");
    expect(rows()[0]).toMatchObject({ note: "new", scoreValue: 55 });
  });

  it("ignores a late response after account data was cleared", async () => {
    const request = Promise.withResolvers<UpsertGameScoreResponse>();
    vi.mocked(upsertGameScore).mockReturnValue(request.promise);
    const write = post(22);
    const done = send(write);
    await vi.waitFor(() => expect(upsertGameScore).toHaveBeenCalledOnce());
    client.clear();
    client.setQueryData(mine, { periodKey, games: [game("a")] });
    request.resolve(answer(22));
    await done;
    expect(currentWrite(client, write)).toBe(false);
    expect(visible()[0]?.viewerHasPlayed).toBe(false);
  });
});

describe("score acknowledgement", () => {
  it("recognizes first plays even for a loss, and never celebrates an action on a score", () => {
    const loss = {
      ...post(0),
      scoreRaw: "X/6",
      extras: { ...post(0).extras, reading: { loss: true, value: null } },
    };
    expect(scoreAcknowledgement(client, loss)).toBe("added");
    expect(scoreAcknowledgement(client, { ...post(1), kind: "fix" })).toBeNull();
    expect(scoreAcknowledgement(client, { ...post(1), moveFrom: "b" })).toBeNull();
    expect(scoreAcknowledgement(client, { ...post(1), kind: "clear" })).toBeNull();
    expect(scoreAcknowledgement(client, { ...post(1), kind: "note", note: "hi" })).toBeNull();
  });

  it("identifies edits on a pending or saved board, including a share by URL", async () => {
    vi.mocked(upsertGameScore).mockResolvedValueOnce(answer(11));
    const saving = send(post(11));
    expect(scoreAcknowledgement(client, post(11))).toBeNull();
    expect(scoreAcknowledgement(client, post(12))).toBe("updated");
    expect(scoreAcknowledgement(client, post(12, "b"))).toBe("added");
    await saving;
    expect(scoreAcknowledgement(client, post(12))).toBe("updated");
    expect(
      scoreAcknowledgement(client, { ...post(12), gameId: null, url: "https://a.example" }),
    ).toBe("updated");
    expect(scoreAcknowledgement(client, { ...post(12), periodKey: "2026-12-09" })).toBe("added");
  });
});
