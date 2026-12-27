import { and, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import {
  games,
  scoreInvites as invites,
  gameScores as scores,
  userGames,
} from "../../db/schema.js";
import {
  containsObjectionableContent,
  OBJECTIONABLE_CONTENT_MESSAGE,
} from "../../lib/contentFilter.js";
import { gameShapeColumns } from "../../lib/gameShapes.js";
import { isNudgeablePeriod } from "../../lib/nudges.js";
import { parseJsonBody } from "../../lib/request.js";
import { requestOriginColumns } from "../../lib/requestContext.js";
import { err, ok } from "../../lib/response.js";
import { connected } from "../../lib/scoreComments.js";
import { isLocalToday } from "../../lib/scoreSchemas.js";
import { afterScorePosted } from "../../lib/scoreWrite.js";

export const scoreInviteRoutes = new Hono();

// The period is the local calendar day of the person responding to the invitation.
// Check it against the server clock, allowing real offsets from UTC−12 to UTC+14.
const today = z
  .object({
    periodKey: z.string(),
    offsetMinutes: z.number().int().min(-720).max(840),
  })
  .refine(
    ({ periodKey, offsetMinutes }) => isLocalToday(periodKey, offsetMinutes),
    "You can only post together today.",
  );

const answerSchema = today.safeExtend({
  accept: z.boolean(),
  scoreValue: z.number().nullable(),
});

const source = and(
  eq(invites.gameId, scores.gameId),
  eq(invites.periodKey, scores.periodKey),
  eq(invites.senderId, scores.userId),
  eq(invites.playGroup, scores.playGroup),
  connected(sql`${invites.senderId}`, sql`${invites.recipientId}`),
);

function noScore(recipientId: string) {
  return sql`NOT EXISTS (SELECT 1 FROM game_scores mine
    WHERE mine.game_id = ${scores.gameId} AND mine.period_key = ${scores.periodKey}
      AND mine.user_id = ${recipientId}::uuid)`;
}

// Invitations outside the library still need a normal card. Only fetch the
// game shape here. The standings query controls rank, visibility and actions.
export async function invitedGamesOutsideLibrary(viewer: string, periodKey: string) {
  if (!isNudgeablePeriod(periodKey)) return [];
  return (
    getDb()
      .selectDistinctOn([games.id], gameShapeColumns)
      .from(invites)
      .innerJoin(scores, source)
      .innerJoin(games, eq(games.id, invites.gameId))
      .leftJoin(userGames, and(eq(userGames.gameId, games.id), eq(userGames.userId, viewer)))
      .where(
        and(
          eq(invites.recipientId, viewer),
          eq(invites.periodKey, periodKey),
          isNull(invites.answeredAt),
          isNull(userGames.gameId),
          noScore(viewer),
        ),
      )
      .orderBy(games.id)
      // Bound extra boards on each Home refresh. Answering one frees its slot.
      .limit(20)
  );
}

scoreInviteRoutes.post("/score-invites/:id/answer", async (c) => {
  const viewer = c.get("userId");
  const id = z.string().uuid().safeParse(c.req.param("id"));
  if (!id.success) return err(c, "NOT_FOUND", "Invitation unavailable.");
  const parsed = await parseJsonBody(c, answerSchema);
  if (!parsed.ok) return parsed.response;
  const { accept, periodKey, scoreValue } = parsed.data;
  const result = await getDb().transaction(async (tx) => {
    const [row] = await tx
      .select({ ...getTableColumns(scores), answeredAt: invites.answeredAt })
      .from(invites)
      .innerJoin(scores, source)
      .where(
        and(
          eq(invites.id, id.data),
          eq(invites.recipientId, viewer),
          eq(invites.periodKey, periodKey),
        ),
      )
      .for("update");
    if (!row?.playGroup) return err(c, "NOT_FOUND", "Invitation unavailable.");
    const { gameId, playGroup } = row;
    if (row.answeredAt) {
      // Lost response: finish follow-ups only for the original, still-present copy.
      if (!accept) return ok(c, { posted: false });
      const [copy] = await tx
        .select()
        .from(scores)
        .where(
          and(
            eq(scores.userId, viewer),
            eq(scores.gameId, gameId),
            eq(scores.periodKey, periodKey),
            eq(scores.playGroup, playGroup),
          ),
        );
      return copy ?? err(c, "CONFLICT", "This invitation has already been answered.");
    }
    if (accept) {
      if ((row.scoreValue === null ? null : Number(row.scoreValue)) !== scoreValue)
        return err(c, "CONFLICT", "The score changed. Review it again.");
      if (containsObjectionableContent(row.scoreRaw))
        return err(c, "VALIDATION", OBJECTIONABLE_CONTENT_MESSAGE);
    }
    await tx.update(invites).set({ answeredAt: new Date() }).where(eq(invites.id, id.data));
    if (!accept) return ok(c, { posted: false });
    // Insert only. A simultaneous paste or a second invitation always keeps its own result.
    // Copy the stored reading, never the author's note or a second training example.
    const [copy] = await tx
      .insert(scores)
      .values({
        userId: viewer,
        gameId,
        periodKey,
        playGroup,
        scoreRaw: row.scoreRaw,
        scoreValue: row.scoreValue,
        scoreSource: row.scoreSource,
        scoreSummary: row.scoreSummary,
        parseStatus: row.parseStatus,
        codeVersion: row.codeVersion,
        pick: row.pick,
        pickAdjusted: row.pickAdjusted,
        entrySource: "crosspost",
        ...requestOriginColumns(),
      })
      .onConflictDoNothing()
      .returning();
    return copy ?? err(c, "CONFLICT", "You already posted for this game today.");
  });
  if (result instanceof Response) return result;
  await afterScorePosted({ row: result, entrySource: "crosspost" });
  return ok(c, { posted: true });
});
