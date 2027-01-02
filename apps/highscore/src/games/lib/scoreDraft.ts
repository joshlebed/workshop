// Which draft the board's composer shows, and what one tap on Post submits.
// React-free and tested (`scoreDraft.test.ts`). The write protocol itself
// (scope, revision basis, Retry and 409 handling) stays in `scoreWrites.ts`
// and `useScoreWrite`; this only decides the draft and the write it becomes.
import type { QueryClient } from "@tanstack/react-query";
import type { GameLeaderboardResponse, GameStandingsEntry } from "@workshop/shared/games";
import { type PendingScore, SCORE_WRITES, type ScoreWrite, targets } from "./pendingScores";
import { draftScoreNote, noteForPost } from "./scoreNotes";
import type { ScorePostExtras } from "./scorePicker";

/** The composer's fields: the result text, the note, and whether it edits my row. */
export interface ScoreDraft {
  scoreRaw: string;
  note: string;
  noteSpoiler?: boolean;
  editing: boolean;
  inviteeIds?: string[];
}

export const EMPTY_SCORE_DRAFT: ScoreDraft = { scoreRaw: "", note: "", editing: false };

/** A failed score write still held in memory, by its opaque mutation ID. */
export interface FailedScoreWrite {
  mutationId: number;
  write: PendingScore | undefined;
}

/** Every failed score write React Query still holds (Edit/Review keeps them alive). */
export function failedScoreWrites(client: QueryClient): FailedScoreWrite[] {
  return client
    .getMutationCache()
    .findAll({ mutationKey: SCORE_WRITES, status: "error" })
    .map((m) => ({ mutationId: m.mutationId, write: m.state.variables as PendingScore }));
}

/**
 * The draft a board opens with. `?draft=<mutation ID>` (Edit after a 400,
 * Review after a 409) reopens that failed write, but only for the viewer who
 * made it, on its game and day, while the mutation is still in memory.
 * Anything else opens empty. Read once when the board mounts: a later poll,
 * response or route change must never replace a draft the player is holding.
 *
 * `board` is the server's own read of this game and day (never the pending
 * overlay). A post that left its note out keeps the stored one; a note of
 * null was a deliberate clear and stays cleared.
 */
export function restoreScoreDraft(input: {
  draftId: string | undefined;
  failed: readonly FailedScoreWrite[];
  viewerId: string | undefined;
  gameId: string | undefined;
  periodKey: string | undefined;
  board: GameLeaderboardResponse | undefined;
}): ScoreDraft {
  const { draftId, viewerId, gameId, periodKey, board } = input;
  if (!draftId || !viewerId || !gameId) return EMPTY_SCORE_DRAFT;
  const failed = input.failed.find((f) => String(f.mutationId) === draftId)?.write;
  if (
    !failed ||
    failed.viewer.id !== viewerId ||
    failed.periodKey !== periodKey ||
    // A first share by URL has no ID yet; Edit/Review routes it to the game it was added as.
    (failed.gameId && failed.gameId !== gameId)
  )
    return EMPTY_SCORE_DRAFT;
  if (failed.kind !== "post" && failed.kind !== "note") return EMPTY_SCORE_DRAFT;
  // A read of another game or day (a late poll for the previous screen) says nothing here.
  const stored =
    board && board.gameId === gameId && board.periodKey === periodKey
      ? board.entries.find((e) => e.userId === viewerId)
      : undefined;
  const scoreRaw = failed.kind === "post" ? failed.scoreRaw : stored?.scoreRaw;
  const note = failed.note === undefined ? stored?.note : failed.note;
  const noteSpoiler = failed.note === undefined ? stored?.noteSpoiler : failed.noteSpoiler;
  return { scoreRaw: scoreRaw ?? "", note: note ?? "", noteSpoiler, editing: true };
}

type BoardGame = { id: string; title: string; url: string };

/**
 * The write one tap on the board's Post/Save sends, or null for nothing.
 * `stored` is my row as the board shows it at the tap (pending writes
 * projected over the latest read); `pending` is this viewer's in-flight writes.
 */
export function composerScoreWrite(input: {
  draft: ScoreDraft;
  stored: Pick<GameStandingsEntry, "scoreRaw" | "note" | "noteSpoiler"> | undefined;
  pending: readonly PendingScore[];
  viewerId: string;
  game: BoardGame;
  periodKey: string;
  extras?: ScorePostExtras;
}): ScoreWrite | null {
  const { draft, stored, game, periodKey, extras } = input;
  const scoreRaw = draft.scoreRaw.trim();
  if (!scoreRaw) return null;
  const myScore = stored?.scoreRaw && stored.scoreRaw.length > 0 ? stored.scoreRaw : null;
  const target = { gameId: game.id, title: game.title, periodKey };
  // Editing a pending result must preserve the whole intended result even if
  // the preceding PUT fails. A note alone could land on the old row.
  const pending = [...input.pending]
    .reverse()
    .find(
      (w) =>
        w.viewer.id === input.viewerId &&
        w.periodKey === periodKey &&
        targets(w, game.id, game.url),
    );
  if (draft.editing && pending?.kind === "post") {
    // The same text keeps the reading it was posted with.
    const reading = scoreRaw === pending.scoreRaw ? pending.extras : extras;
    return {
      ...target,
      kind: "post",
      scoreRaw,
      note: draftScoreNote(draft.note),
      noteSpoiler: draft.noteSpoiler,
      entrySource: pending.entrySource,
      ...(pending.inviteeIds && { inviteeIds: pending.inviteeIds }),
      ...(reading ? { extras: reading } : {}),
    };
  }
  const note = noteForPost(
    draft.note,
    stored?.note ?? null,
    draft.editing,
    draft.noteSpoiler,
    stored?.noteSpoiler,
  );
  // A note-only edit keeps the original posting time and parser choice.
  if (draft.editing && scoreRaw === myScore?.trim()) {
    return note === undefined
      ? null
      : { ...target, kind: "note", note, noteSpoiler: draft.noteSpoiler };
  }
  return {
    ...target,
    kind: "post",
    scoreRaw,
    ...(draft.inviteeIds && { inviteeIds: draft.inviteeIds }),
    ...(extras ? { extras } : {}),
    ...(note !== undefined ? { note, noteSpoiler: draft.noteSpoiler } : {}),
  };
}

/** Teach v2's "Post to <other game>": the draft goes to that game instead, on the same day. */
export function postToOtherScoreWrite(input: {
  draft: ScoreDraft;
  fromGameId: string;
  other: { id: string; title: string };
  periodKey: string;
}): ScoreWrite | null {
  const { draft, fromGameId, other, periodKey } = input;
  const scoreRaw = draft.scoreRaw.trim();
  if (scoreRaw.length === 0) return null;
  const note = draftScoreNote(draft.note);
  return {
    kind: "post",
    gameId: other.id,
    title: other.title,
    scoreRaw,
    periodKey,
    ...(note ? { note, noteSpoiler: draft.noteSpoiler } : {}),
    extras: {
      body: { wrongGame: { gameId: fromGameId, choice: "there" } },
      scoreDirection: null,
    },
  };
}

/** What "Clear score" asks first. A shared score goes for everyone who has credit for it. */
export function clearScoreConfirm(input: {
  entry: Pick<GameStandingsEntry, "playedWith" | "commentCount"> | undefined;
  isToday: boolean;
  /** "Yesterday", "Sep 4": the day being cleared, when it is not today. */
  dateLabel: string;
}): { title: string; message: string } {
  const { entry, isToday, dateLabel } = input;
  if (entry?.playedWith?.length) {
    return {
      title: "Clear the score for everyone?",
      message: "Everyone loses credit for this play. The score and all replies will be deleted.",
    };
  }
  return {
    title: isToday ? "Clear your score for today?" : `Clear your score for ${dateLabel}?`,
    message: entry?.commentCount
      ? "Your score and its replies will be removed. Other days are kept."
      : "Your result is removed. Scores on other days are kept.",
  };
}
