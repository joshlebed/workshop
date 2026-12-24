// The one rule for `game_scores.note` — a player's own words beside their
// score ("no hints", "played together", "left hand only"). A note is context
// for friends: it never changes the score, its rank or its "posted" time, and
// nothing in parsing or ranking reads it.
//
// Written two ways: with the score (an optional `note` on either score upsert;
// absent = leave the stored note alone) or on its own (the note route, for an
// edit that changes only the note).
//
// Stored value: NULL, or 1–SCORE_NOTE_MAX_LENGTH characters on one line with
// no hidden characters and no surrounding whitespace. The
// `game_scores_note_check` CHECK (migration 0070) is the database backstop.
// Friends see it verbatim, so it passes the same content filter as names and
// score text (Guideline 1.2), and a score report snapshots it.

import { normalizeScoreNote, SCORE_NOTE_MAX_LENGTH, scoreNoteLength } from "@workshop/shared/games";
import { z } from "zod";
import { containsObjectionableContent, OBJECTIONABLE_CONTENT_MESSAGE } from "./contentFilter.js";
import { withoutHidden } from "./untrustedText.js";

/** Typed note → stored value: hidden characters out, one line, trimmed. Blank → null. */
export function cleanScoreNote(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = normalizeScoreNote(withoutHidden(raw));
  return cleaned.length === 0 ? null : cleaned;
}

/** A typed note on the wire. Generous raw cap: what counts is the cleaned length. */
export const scoreNoteInputSchema = z.union([z.string().max(1000, "note too long"), z.null()]);

export const setScoreNoteSchema = z.object({
  note: scoreNoteInputSchema,
  noteSpoiler: z.boolean().optional(),
});

export type ScoreNoteResult =
  | { ok: true; note: string | null }
  | { ok: false; code: "TOO_LONG" | "OBJECTIONABLE_CONTENT"; message: string };

/** Validate a typed note. The caller stores `note` (null = clear). */
export function validateScoreNote(raw: string | null): ScoreNoteResult {
  const note = cleanScoreNote(raw);
  if (note === null) return { ok: true, note };
  if (scoreNoteLength(note) > SCORE_NOTE_MAX_LENGTH) {
    return {
      ok: false,
      code: "TOO_LONG",
      message: `Keep notes to ${SCORE_NOTE_MAX_LENGTH} characters.`,
    };
  }
  if (containsObjectionableContent(note)) {
    return { ok: false, code: "OBJECTIONABLE_CONTENT", message: OBJECTIONABLE_CONTENT_MESSAGE };
  }
  return { ok: true, note };
}
