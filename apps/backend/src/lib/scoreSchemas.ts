// Request schemas shared by the Lists score routes (routes/v1/scores.ts) and
// the Games score routes (routes/v1/games.ts) — one definition, not two
// drifting copies.

import { GAME_SCORE_ENTRY_SOURCES } from "@workshop/shared/constants";
import { z } from "zod";
import { scoreNoteInputSchema } from "./scoreNotes.js";

export const periodKeySchema = z
  .string()
  .min(1, "periodKey required")
  .max(64, "periodKey too long")
  .refine((s) => /^[A-Za-z0-9_\-:.]+$/.test(s), "periodKey contains invalid characters");

export const scoreRawSchema = z.string().min(1, "scoreRaw required").max(2000, "scoreRaw too long");

/**
 * The revision a score post replaces (`writeScoreIfCurrent`): the
 * `updatedAt` of the row the player saw, or null when they saw none. Absent
 * on older clients, whose posts stay unconditional.
 */
export const expectedUpdatedAtSchema = z.string().datetime({ offset: true }).nullable().optional();

export const upsertScoreSchema = z.object({
  periodKey: periodKeySchema,
  scoreRaw: scoreRawSchema,
  // Optional provenance: which surface produced this write. Omitted by
  // pre-observability clients; stored on `game_scores.entry_source` as-is.
  entrySource: z.enum(GAME_SCORE_ENTRY_SOURCES).optional(),
  // The player's note (`lib/scoreNotes.ts`). Absent = keep the stored one;
  // null or blank = clear it.
  note: scoreNoteInputSchema.optional(),
  noteSpoiler: z.boolean().optional(),
  expectedUpdatedAt: expectedUpdatedAtSchema,
});
