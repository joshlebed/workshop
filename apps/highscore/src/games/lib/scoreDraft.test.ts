import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "@workshop/api-client/apiError";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { GameLeaderboardResponse, UpsertGameScoreResponse } from "@workshop/shared/games";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { upsertGameScore } from "../api/games";
import type { PendingScore } from "./pendingScores";
import {
  clearScoreConfirm,
  composerScoreWrite,
  EMPTY_SCORE_DRAFT,
  type FailedScoreWrite,
  failedScoreWrites,
  postToOtherScoreWrite,
  restoreScoreDraft,
  type ScoreDraft,
} from "./scoreDraft";
import { executeWrite, matchScoreScope, withScoreBasis } from "./scoreWrites";

vi.mock("../api/games", () => ({
  upsertGameScore: vi.fn(),
  clearGameScore: vi.fn(),
  addGame: vi.fn(),
  setScoreNote: vi.fn(),
  setGameScoreSpec: vi.fn(),
}));
vi.mock("../api/teach", () => ({ applyScorePick: vi.fn() }));

const viewer = { id: "me", displayName: "Jo" };
const periodKey = "2026-12-14";
const timestamp = `${periodKey}T12:00:00.000Z`;
const T790 = "2026-12-14T12:05:00.456Z";
const game = { id: "g1", title: "MapTap", url: "https://maptap.gg" };
const share = (score: number) => `www.maptap.gg Dec 14\nFinal score: ${score}`;

function post(score: number, extra: Partial<PendingScore> = {}): PendingScore {
  return {
    kind: "post",
    gameId: game.id,
    title: game.title,
    periodKey,
    scoreRaw: share(score),
    viewer,
    timestamp,
    ...extra,
  } as PendingScore;
}
function row(score: number, note: string | null = null, updatedAt = T790) {
  return {
    userId: viewer.id,
    displayName: viewer.displayName,
    avatarVersion: null,
    scoreRaw: share(score),
    scoreValue: score,
    rank: 1,
    reactions: [],
    note,
    updatedAt,
  };
}
function board(entries: ReturnType<typeof row>[], at = { gameId: game.id, periodKey }) {
  return { ...at, entries } satisfies GameLeaderboardResponse;
}
const failedAs = (write: PendingScore, mutationId = 7): FailedScoreWrite[] => [
  { mutationId, write },
];
const restore = (
  write: PendingScore | undefined,
  overrides: Partial<Parameters<typeof restoreScoreDraft>[0]> = {},
) =>
  restoreScoreDraft({
    draftId: "7",
    failed: write ? failedAs(write) : [],
    viewerId: viewer.id,
    gameId: game.id,
    periodKey,
    board: board([row(790, "stored note")]),
    ...overrides,
  });

describe("restoreScoreDraft", () => {
  it("reopens a refused post for the same viewer, game and day", () => {
    expect(restore(post(770, { note: "two hands" }))).toEqual({
      scoreRaw: share(770),
      note: "two hands",
      editing: true,
    });
  });

  it("never opens another viewer's draft (an account switch keeps the mutation in memory)", () => {
    expect(restore(post(770), { viewerId: "someone-else" })).toBe(EMPTY_SCORE_DRAFT);
    expect(restore(post(770), { viewerId: undefined })).toBe(EMPTY_SCORE_DRAFT);
  });

  it("opens only on the game the write targeted", () => {
    expect(restore(post(770), { gameId: "g2" })).toBe(EMPTY_SCORE_DRAFT);
    expect(restore(post(770), { gameId: undefined })).toBe(EMPTY_SCORE_DRAFT);
  });

  it("opens only on the day the write targeted, not a day switched to later", () => {
    expect(restore(post(770), { periodKey: "2026-12-13" })).toBe(EMPTY_SCORE_DRAFT);
    expect(restore(post(770), { periodKey: undefined })).toBe(EMPTY_SCORE_DRAFT);
  });

  it("opens empty once the mutation has expired or for an unknown ID", () => {
    expect(restore(undefined)).toBe(EMPTY_SCORE_DRAFT);
    expect(restore(post(770), { draftId: "8" })).toBe(EMPTY_SCORE_DRAFT);
    expect(restore(post(770), { draftId: undefined })).toBe(EMPTY_SCORE_DRAFT);
    // The ID is an opaque mutation number; the write itself may have been collected.
    expect(restore(post(770), { failed: [{ mutationId: 7, write: undefined }] })).toBe(
      EMPTY_SCORE_DRAFT,
    );
  });

  it("reopens a first share by URL on the board its game was added as", () => {
    const byUrl = post(770, { gameId: null, url: "https://maptap.gg/" } as Partial<PendingScore>);
    expect(restore(byUrl)).toMatchObject({ scoreRaw: share(770), editing: true });
  });

  it("does not reopen clears or picks", () => {
    expect(
      restore({ kind: "clear", gameId: game.id, title: "x", periodKey, viewer, timestamp }),
    ).toBe(EMPTY_SCORE_DRAFT);
    expect(restore(post(770, { kind: "fix" } as Partial<PendingScore>))).toBe(EMPTY_SCORE_DRAFT);
  });

  it("keeps the stored note when the post left it out, and a deliberate clear stays cleared", () => {
    expect(restore(post(770)).note).toBe("stored note");
    expect(restore(post(770, { note: null })).note).toBe("");
  });

  it("reopens a refused note over the stored result", () => {
    const note = (value: string | null): PendingScore => ({
      kind: "note",
      gameId: game.id,
      title: game.title,
      periodKey,
      note: value,
      viewer,
      timestamp,
    });
    expect(restore(note("new note"))).toEqual({
      scoreRaw: share(790),
      note: "new note",
      editing: true,
    });
    expect(restore(note(null))).toEqual({ scoreRaw: share(790), note: "", editing: true });
    // No stored row read yet: the text is blank but the edit still opens.
    expect(restore(note("n"), { board: undefined })).toEqual({
      scoreRaw: "",
      note: "n",
      editing: true,
    });
  });

  it("ignores a late read for another game or day", () => {
    const stale = board([row(500, "old day note")], { gameId: game.id, periodKey: "2026-12-13" });
    expect(restore(post(770), { board: stale })).toEqual({
      scoreRaw: share(770),
      note: "",
      editing: true,
    });
    const other = board([row(500, "other game")], { gameId: "g2", periodKey });
    expect(restore(post(770), { board: other }).note).toBe("");
  });
});

describe("composerScoreWrite", () => {
  const draft = (scoreRaw: string, note = "", editing = false): ScoreDraft => ({
    scoreRaw,
    note,
    editing,
  });
  const write = (
    d: ScoreDraft,
    stored?: { scoreRaw: string | null; note?: string | null; noteSpoiler?: boolean },
    pending: PendingScore[] = [],
  ) =>
    composerScoreWrite({
      draft: d,
      stored,
      pending,
      viewerId: viewer.id,
      game,
      periodKey,
    });
  const target = { gameId: game.id, title: game.title, periodKey };

  it("restores the spoiler selection and saves a flag-only edit as a note", () => {
    const tagged = restore(post(770, { note: "double E", noteSpoiler: true }));
    expect(tagged.noteSpoiler).toBe(true);
    const stored = { scoreRaw: share(770), note: "double E", noteSpoiler: true };
    expect(write(tagged, stored)).toBeNull();
    expect(write({ ...tagged, noteSpoiler: false }, stored)).toMatchObject({
      kind: "note",
      note: "double E",
      noteSpoiler: false,
    });
  });

  it("sends nothing for a blank draft", () => {
    expect(write(draft("   "))).toBeNull();
  });

  it("a first post sends the note only when there is one", () => {
    expect(write(draft(` ${share(770)} `))).toEqual({
      ...target,
      kind: "post",
      scoreRaw: share(770),
    });
    expect(write(draft(share(770), "  nice "))).toMatchObject({ note: "nice" });
  });

  it("passes the dry run's extras with a post", () => {
    const extras = { body: { previewSeen: true }, scoreDirection: null };
    expect(
      composerScoreWrite({
        draft: draft(share(770)),
        stored: undefined,
        pending: [],
        viewerId: viewer.id,
        game,
        periodKey,
        extras,
      }),
    ).toMatchObject({ kind: "post", extras });
  });

  it("an edit with the same text sends the note alone, null to clear, nothing when unchanged", () => {
    const stored = { scoreRaw: share(790), note: "old" };
    expect(write(draft(share(790), "new", true), stored)).toEqual({
      ...target,
      kind: "note",
      note: "new",
    });
    expect(write(draft(share(790), "", true), stored)).toEqual({
      ...target,
      kind: "note",
      note: null,
    });
    expect(write(draft(share(790), "old", true), stored)).toBeNull();
  });

  it("an edit with new text omits an unchanged note and sends a cleared one as null", () => {
    const stored = { scoreRaw: share(790), note: "old" };
    const omitted = write(draft(share(770), "old", true), stored);
    expect(omitted).toEqual({ ...target, kind: "post", scoreRaw: share(770) });
    expect(omitted && "note" in omitted).toBe(false);
    expect(write(draft(share(770), "", true), stored)).toMatchObject({ note: null });
  });

  it("an edit of a pending post resends the whole result, keeping its source and reading", () => {
    const extras = { body: { previewSeen: true }, scoreDirection: null };
    const inFlight = post(770, { entrySource: "share_extension", extras, note: "a" });
    // The overlay already shows the pending 770, but a note alone could hit the old row.
    const same = write(draft(share(770), "", true), { scoreRaw: share(770), note: "a" }, [
      inFlight,
    ]);
    expect(same).toEqual({
      ...target,
      kind: "post",
      scoreRaw: share(770),
      note: null,
      entrySource: "share_extension",
      extras,
    });
    const changed = write(draft(share(771), "b", true), undefined, [inFlight]);
    expect(changed).toEqual({
      ...target,
      kind: "post",
      scoreRaw: share(771),
      note: "b",
      entrySource: "share_extension",
    });
  });

  it("a pending first share by URL counts as the pending post for this game", () => {
    const byUrl = post(770, { gameId: null, url: "https://maptap.gg/" } as Partial<PendingScore>);
    expect(
      write(draft(share(770), "", true), { scoreRaw: share(770), note: null }, [byUrl]),
    ).toMatchObject({ kind: "post", scoreRaw: share(770), note: null });
  });

  it("ignores pending writes of another viewer, game or day", () => {
    const stored = { scoreRaw: share(790), note: null };
    for (const other of [
      post(790, { viewer: { id: "someone-else", displayName: null } }),
      post(790, { gameId: "g2" }),
      post(790, { periodKey: "2026-12-13" }),
    ]) {
      expect(write(draft(share(790), "hi", true), stored, [other])).toEqual({
        ...target,
        kind: "note",
        note: "hi",
      });
    }
  });

  it("decides against the row shown at the tap, not the one the draft opened over", () => {
    // Review opened 770 over a stale 770; a poll then brought the 790 correction.
    const review = draft(share(770), "", true);
    expect(write(review, { scoreRaw: share(770), note: null })).toBeNull();
    expect(write(review, { scoreRaw: share(790), note: null })).toEqual({
      ...target,
      kind: "post",
      scoreRaw: share(770),
    });
  });
});

describe("postToOtherScoreWrite", () => {
  it("moves the draft and its note to the other game as a wrong-game post", () => {
    expect(
      postToOtherScoreWrite({
        draft: { scoreRaw: ` ${share(770)} `, note: " n ", editing: false },
        fromGameId: game.id,
        other: { id: "g2", title: "Other" },
        periodKey,
      }),
    ).toEqual({
      kind: "post",
      gameId: "g2",
      title: "Other",
      scoreRaw: share(770),
      periodKey,
      note: "n",
      extras: { body: { wrongGame: { gameId: game.id, choice: "there" } }, scoreDirection: null },
    });
    expect(
      postToOtherScoreWrite({
        draft: { scoreRaw: " ", note: "", editing: false },
        fromGameId: game.id,
        other: { id: "g2", title: "Other" },
        periodKey,
      }),
    ).toBeNull();
  });
});

// The stale-overwrite incident end to end through the pure decisions and the
// real write protocol: a lost 770 response, a 790 correction elsewhere, a
// refused Retry, then Review.
describe("Review after a score conflict", () => {
  let client: QueryClient;
  const leaderboard = queryKeys.games.leaderboard(game.id, periodKey);
  const tap = (input: PendingScore) => withScoreBasis(client, matchScoreScope(client, input));
  const sent = (call: number) => vi.mocked(upsertGameScore).mock.calls[call]?.[1];

  beforeEach(() => {
    client = new QueryClient();
    client.setQueryData(leaderboard, board([]));
  });
  afterEach(() => {
    client.clear();
    vi.resetAllMocks();
  });

  it("reopens the refused 770 and submits it with the 790's exact revision", async () => {
    const conflict = new ApiError("CONFLICT", "changed somewhere else", 409, {
      code: "SCORE_CONFLICT",
    });
    // Retry of the lost 770: create-only, refused because 790 is stored.
    vi.mocked(upsertGameScore).mockRejectedValueOnce(conflict);
    const retry = tap(post(770, { note: "first try" }));
    await expect(executeWrite(client, retry, "token")).rejects.toBe(conflict);
    expect(sent(0)).toMatchObject({ expectedUpdatedAt: null });
    // The board refetches the 790 correction.
    client.setQueryData(leaderboard, board([row(790, null, T790)]));

    const failed = failedScoreWrites(client);
    const restored = restoreScoreDraft({
      draftId: String(failed.at(-1)?.mutationId),
      failed,
      viewerId: viewer.id,
      gameId: game.id,
      periodKey,
      board: client.getQueryData(leaderboard),
    });
    expect(restored).toEqual({ scoreRaw: share(770), note: "first try", editing: true });

    const review = composerScoreWrite({
      draft: restored,
      stored: row(790, null, T790),
      pending: [],
      viewerId: viewer.id,
      game,
      periodKey,
    });
    expect(review).toMatchObject({ kind: "post", scoreRaw: share(770), note: "first try" });
    if (!review) throw new Error("expected a write");

    const answer: UpsertGameScoreResponse = {
      score: { ...row(770), gameId: game.id, periodKey, createdAt: timestamp },
    } as UpsertGameScoreResponse;
    vi.mocked(upsertGameScore).mockResolvedValueOnce(answer);
    await executeWrite(client, tap({ ...review, viewer, timestamp }), "token");
    expect(sent(1)).toMatchObject({ scoreRaw: share(770), expectedUpdatedAt: T790 });
  });
});

describe("clearScoreConfirm", () => {
  const ask = (
    entry: Parameters<typeof clearScoreConfirm>[0]["entry"],
    day: { isToday: boolean; dateLabel: string } = { isToday: true, dateLabel: "Today" },
  ) => clearScoreConfirm({ entry, ...day });

  it("names the day being cleared", () => {
    expect(ask({}).title).toBe("Clear your score for today?");
    expect(ask({}, { isToday: false, dateLabel: "Yesterday" }).title).toBe(
      "Clear your score for Yesterday?",
    );
  });

  it("mentions replies only when there are some", () => {
    expect(ask({ commentCount: 0 }).message).toBe(
      "Your result is removed. Scores on other days are kept.",
    );
    expect(ask({ commentCount: 2 }).message).toContain("its replies will be removed");
  });

  it("warns that a shared score goes for everyone, on any day", () => {
    const shared = { playedWith: [{ userId: "a", displayName: "Alex" }], commentCount: 2 };
    for (const isToday of [true, false]) {
      const { title, message } = ask(shared, { isToday, dateLabel: "Yesterday" });
      expect(title).toBe("Clear the score for everyone?");
      expect(message).toContain("Everyone loses credit");
    }
    expect(ask({ playedWith: [] }).title).toBe("Clear your score for today?");
  });
});
