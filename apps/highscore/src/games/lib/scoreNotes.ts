// A player's note on their own score — "no hints", "played together", "left
// hand only". Context for friends, never part of the score: it does not
// change the value, the rank or the "posted" time. Typed in the optional
// field under a paste box (`components/NoteField`) and sent with the post, or
// on its own when an edit changes only the note. The server owns the rules
// (`apps/backend/src/lib/scoreNotes.ts`); this is the client's pure side.
// React-free and tested.

import { ApiError, apiErrorCode } from "@workshop/api-client/apiError";
import type {
  GameLeaderboardResponse,
  GameStandingsEntry,
  GamesResponse,
} from "@workshop/shared/games";
import { normalizeScoreNote, SCORE_NOTE_MAX_LENGTH, scoreNoteLength } from "@workshop/shared/games";

export const SCORE_NOTE_PLACEHOLDER = "Add a note for friends";

/** The count appears only this close to the cap. */
const COUNTER_FROM = SCORE_NOTE_MAX_LENGTH - 20;

/** The note the field would save: one line, trimmed. Empty = none. */
export function draftScoreNote(draft: string): string | null {
  const note = normalizeScoreNote(draft);
  return note.length === 0 ? null : note;
}

/** Whether the field's note differs from the stored one (blank = none). */
export function scoreNoteChanged(
  draft: string,
  current: string | null | undefined,
  spoiler?: boolean,
  storedSpoiler?: boolean,
): boolean {
  const note = draftScoreNote(draft);
  return note !== (current ?? null) || (!!note && !!spoiler !== !!storedSpoiler);
}

/** Whether the field's note can be sent: none, or one within the cap. */
export function scoreNoteFits(draft: string): boolean {
  const note = draftScoreNote(draft);
  return note === null || scoreNoteLength(note) <= SCORE_NOTE_MAX_LENGTH;
}

/**
 * What a post sends as `note`: on a first post, the note when there is one;
 * on an edit, the new note (null clears it) only when it changed. Undefined
 * = leave the field out, so the stored note stays as it is.
 */
export function noteForPost(
  draft: string,
  current: string | null | undefined,
  isEdit: boolean,
  spoiler?: boolean,
  storedSpoiler?: boolean,
): string | null | undefined {
  const note = draftScoreNote(draft);
  if (!isEdit) return note ?? undefined;
  return scoreNoteChanged(draft, current, spoiler, storedSpoiler) ? note : undefined;
}

/** "72/80" near the cap (null until then); `over` once it no longer fits. */
export function scoreNoteCounter(draft: string): { label: string; over: boolean } | null {
  const length = scoreNoteLength(normalizeScoreNote(draft));
  if (length <= COUNTER_FROM) return null;
  return { label: `${length}/${SCORE_NOTE_MAX_LENGTH}`, over: length > SCORE_NOTE_MAX_LENGTH };
}

/** A refused or failed note-only save, in a few words. */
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
  noteSpoiler?: boolean;
}

function withNote(
  entries: GameStandingsEntry[],
  { userId, noteSpoiler }: ScoreNoteTarget,
  note: string | null,
): GameStandingsEntry[] | null {
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.userId !== userId) return entry;
    changed = true;
    return { ...entry, note, noteSpoiler };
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
    const entries = withNote(mg.standings.entries, target, note);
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
  const entries = withNote(data.entries, target, note);
  return entries ? { ...data, entries } : data;
}
