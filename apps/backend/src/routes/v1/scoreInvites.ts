import { and, eq, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import {
  games,
  scoreInvites as invites,
  gameScorePlayers as players,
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
import { isLocalToday, periodKeySchema } from "../../lib/scoreSchemas.js";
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
  return sql`NOT EXISTS (SELECT 1 FROM game_score_players mine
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
      .select({
        gameId: scores.gameId,
        userId: scores.userId,
        scoreValue: scores.scoreValue,
        scoreRaw: scores.scoreRaw,
        answeredAt: invites.answeredAt,
      })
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
    if (!row) return err(c, "NOT_FOUND", "Invitation unavailable.");
    const { gameId, userId: ownerId } = row;
    const credit = { userId: viewer, gameId, updatedAt: row.answeredAt ?? new Date() };
    if (row.answeredAt) {
      if (!accept) return ok(c, { posted: false });
      const [existing] = await tx
        .select({ id: players.userId })
        .from(players)
        .where(
          and(
            eq(players.gameId, gameId),
            eq(players.userId, viewer),
            eq(players.ownerId, ownerId),
            eq(players.periodKey, periodKey),
          ),
        );
      return existing ? credit : err(c, "CONFLICT", "This invitation has already been answered.");
    }
    if (accept) {
      if ((row.scoreValue === null ? null : Number(row.scoreValue)) !== scoreValue)
        return err(c, "CONFLICT", "The score changed. Review it again.");
      if (containsObjectionableContent(row.scoreRaw))
        return err(c, "VALIDATION", OBJECTIONABLE_CONTENT_MESSAGE);
      const [added] = await tx
        .insert(players)
        .values({
          userId: viewer,
          gameId,
          periodKey,
          ownerId,
          ...requestOriginColumns(),
        })
        .onConflictDoNothing()
        .returning({ id: players.userId });
      if (!added) return err(c, "CONFLICT", "You already posted for this game today.");
    }
    await tx.update(invites).set({ answeredAt: credit.updatedAt }).where(eq(invites.id, id.data));
    return accept ? credit : ok(c, { posted: false });
  });
  if (result instanceof Response) return result;
  await afterScorePosted({ row: result, entrySource: "crosspost" });
  return ok(c, { posted: true });
});

// Only the poster may remove others. Leaving never edits the score.
scoreInviteRoutes.delete("/:id/scores/:periodKey/:ownerId/players/:playerId", async (c) => {
  const params = z
    .object({
      id: z.string().uuid(),
      periodKey: periodKeySchema,
      ownerId: z.string().uuid(),
      playerId: z.string().uuid(),
    })
    .safeParse(c.req.param());
  if (!params.success) return err(c, "NOT_FOUND", "Player unavailable.");
  const { id, periodKey, ownerId, playerId } = params.data;
  const viewer = c.get("userId");
  if (playerId === ownerId || (viewer !== playerId && viewer !== ownerId))
    return err(c, "NOT_FOUND", "Player unavailable.");
  await getDb()
    .delete(players)
    .where(
      and(
        eq(players.gameId, id),
        eq(players.periodKey, periodKey),
        eq(players.ownerId, ownerId),
        eq(players.userId, playerId),
      ),
    );
  return ok(c, { ok: true });
});
