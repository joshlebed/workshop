// A player's note on their own score — "no hints", "played together", "left
// hand only". Context for friends, never part of the score: it does not
// change the value, the rank or the "posted" time. Stored and checked by the
// server (`PUT /v1/games/:id/scores/:periodKey/note`, `lib/scoreNotes.ts`);
// this module is the client's pure side: the sheet's rules and copy, and the
// cache writes that show a saved note at once. React-free and tested.

import { ApiError, apiErrorCode } from "@workshop/api-client/apiError";
import type {
  GameLeaderboardResponse,
  GameStandingsEntry,
  GamesResponse,
} from "@workshop/shared/games";
import { normalizeScoreNote, SCORE_NOTE_MAX_LENGTH, scoreNoteLength } from "@workshop/shared/games";

/**
 * One-tap starters under the box. Tapping one fills the box (it stays
 * editable); the emoji makes a note scannable on a busy board.
 */
export const SCORE_NOTE_SUGGESTIONS = [
  "🙅 No hints",
  "👯 Played together",
  "🍀 Lucky guess",
  "🫠 Rough one",
  "🙈 I cheated",
] as const;

export const SCORE_NOTE_PLACEHOLDER = "Played left-handed, no hints…";
/** Under the box: what a note is for, and what it isn't. */
export const SCORE_NOTE_CAPTION = "Shown with your score. Never changes your rank.";
/** Replaces the caption while the draft is past the cap. */
export const SCORE_NOTE_TOO_LONG = `Too long. Keep it to ${SCORE_NOTE_MAX_LENGTH} characters.`;

/** The note the box would save: one line, trimmed. Empty = none. */
export function draftScoreNote(draft: string): string | null {
  const note = normalizeScoreNote(draft);
  return note.length === 0 ? null : note;
}

/** Whether Save does something: the cleaned draft fits and differs from what is stored. */
export function canSaveScoreNote(draft: string, current: string | null | undefined): boolean {
  const next = draftScoreNote(draft);
  if (next !== null && scoreNoteLength(next) > SCORE_NOTE_MAX_LENGTH) return false;
  return next !== (current ?? null);
}

/** "12/80" for a non-empty draft (null when empty); `over` once it no longer fits. */
export function scoreNoteCounter(draft: string): { label: string; over: boolean } | null {
  const length = scoreNoteLength(normalizeScoreNote(draft));
  if (length === 0) return null;
  return { label: `${length}/${SCORE_NOTE_MAX_LENGTH}`, over: length > SCORE_NOTE_MAX_LENGTH };
}

/** The toast after a save. */
export function scoreNoteSavedMessage(note: string | null, previous: string | null): string {
  if (note === null) return "Note removed";
  return previous ? "Note updated" : "Note added";
}

/** A refused or failed save, in a few words. */
export function scoreNoteErrorMessage(error: unknown): string {
  const code = apiErrorCode(error);
  if (code === "OBJECTIONABLE_CONTENT") return "Notes can't include slurs or abuse";
  if (code === "TOO_LONG") return "That note is too long";
  if (error instanceof ApiError && error.status === 404) return "Post a score first";
  return "Couldn't save the note";
}

/** Where a note is being written: the viewer's score for one game on one day. */
export interface ScoreNoteTarget {
  gameId: string;
  periodKey: string;
  userId: string;
}

function withNote(
  entries: GameStandingsEntry[],
  userId: string,
  note: string | null,
): GameStandingsEntry[] | null {
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.userId !== userId) return entry;
    changed = true;
    return { ...entry, note };
  });
  return changed ? next : null;
}

/** The cached `GET /v1/games` list with the note on the viewer's row for that day. */
export function applyScoreNoteToGames(
  data: GamesResponse | undefined,
  target: ScoreNoteTarget,
  note: string | null,
): GamesResponse | undefined {
  if (!data) return data;
  let changed = false;
  const games = data.games.map((mg) => {
    if (mg.gameId !== target.gameId || mg.standings.periodKey !== target.periodKey) return mg;
    const entries = withNote(mg.standings.entries, target.userId, note);
    if (!entries) return mg;
    changed = true;
    return { ...mg, standings: { ...mg.standings, entries } };
  });
  return changed ? { ...data, games } : data;
}

/** The cached board for that game and day with the note on the viewer's row. */
export function applyScoreNoteToBoard(
  data: GameLeaderboardResponse | undefined,
  target: ScoreNoteTarget,
  note: string | null,
): GameLeaderboardResponse | undefined {
  if (!data || data.gameId !== target.gameId || data.periodKey !== target.periodKey) return data;
  const entries = withNote(data.entries, target.userId, note);
  return entries ? { ...data, entries } : data;
}
