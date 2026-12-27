// Request schemas shared by the Lists score routes (routes/v1/scores.ts) and
// the Games score routes (routes/v1/games.ts) — one definition, not two
// drifting copies.

import { GAME_SCORE_ENTRY_SOURCES } from "@workshop/shared/constants";
import { MAX_SCORE_INVITEES } from "@workshop/shared/games";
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
const scoreRevision = z.string().datetime({ offset: true });
export const expectedUpdatedAtSchema = scoreRevision.nullable().optional();

export function isLocalToday(periodKey: string, offsetMinutes: number) {
  return periodKey === new Date(Date.now() + offsetMinutes * 60_000).toISOString().slice(0, 10);
}

const recipients = z.object({
  recipientIds: z.array(z.string().uuid().toLowerCase()).min(1).max(MAX_SCORE_INVITEES),
  offsetMinutes: z.number().int().min(-720).max(840),
});
export const invitationsSchema = recipients
  .extend({ shareNote: z.boolean().optional() })
  .optional();
export const savedScoreInvitationsSchema = recipients.extend({ expectedUpdatedAt: scoreRevision });

export function validInviteDay(post: {
  periodKey: string;
  invitations?: z.infer<typeof invitationsSchema>;
}) {
  return !post.invitations || isLocalToday(post.periodKey, post.invitations.offsetMinutes);
}

export const upsertScoreSchema = z
  .object({
    invitations: invitationsSchema,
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
  })
  .refine(validInviteDay, "You can only post together today.");
