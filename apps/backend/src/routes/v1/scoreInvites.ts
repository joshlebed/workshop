import type { ScoreInvite } from "@workshop/shared/games";
import { and, desc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { games, scoreInvites as invites, gameScores as scores, users } from "../../db/schema.js";
import {
  containsObjectionableContent,
  OBJECTIONABLE_CONTENT_MESSAGE,
} from "../../lib/contentFilter.js";
import { gameScoreUnit } from "../../lib/gameShapes.js";
import { isNudgeablePeriod } from "../../lib/nudges.js";
import { parseJsonBody } from "../../lib/request.js";
import { requestOriginColumns } from "../../lib/requestContext.js";
import { err, ok } from "../../lib/response.js";
import { connected } from "../../lib/scoreComments.js";
import { afterScorePosted } from "../../lib/scoreWrite.js";
import { rateLimit } from "../../middleware/rate-limit.js";

export const scoreInviteRoutes = new Hono();

// The period is the local calendar day of the person tapping Invite or Post.
// Check it against the server clock, allowing real offsets from UTC−12 to UTC+14.
const today = z
  .object({
    periodKey: z.string(),
    offsetMinutes: z.number().int().min(-720).max(840),
  })
  .refine(
    ({ periodKey, offsetMinutes }) =>
      periodKey === new Date(Date.now() + offsetMinutes * 60000).toISOString().slice(0, 10),
    "You can only post together today.",
  );

const sendSchema = today.safeExtend({
  recipientId: z.string().uuid().toLowerCase(),
  updatedAt: z.string().datetime(),
});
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

// Bound the cost of home polling. Each answer reveals the next invite, if any.
export async function nextScoreInvite(
  viewer: string,
  periodKey: string,
): Promise<ScoreInvite | undefined> {
  if (!isNudgeablePeriod(periodKey)) return;
  const [row] = await getDb()
    .select({
      id: invites.id,
      senderId: invites.senderId,
      displayName: users.displayName,
      gameId: games.id,
      title: games.title,
      scoreUnit: games.scoreUnit,
      gameKey: games.gameKey,
      scoreRaw: scores.scoreRaw,
      scoreValue: scores.scoreValue,
    })
    .from(invites)
    .innerJoin(scores, source)
    .innerJoin(games, eq(games.id, invites.gameId))
    .innerJoin(users, eq(users.id, invites.senderId))
    .where(
      and(
        eq(invites.recipientId, viewer),
        eq(invites.periodKey, periodKey),
        isNull(invites.answeredAt),
        noScore(viewer),
      ),
    )
    .orderBy(desc(invites.createdAt), invites.id)
    .limit(1);
  if (!row) return;
  const { gameKey, scoreUnit, scoreValue, ...rest } = row;
  return {
    ...rest,
    scoreUnit: gameScoreUnit({ gameKey, scoreUnit }),
    scoreValue: scoreValue === null ? null : Number(scoreValue),
  };
}

scoreInviteRoutes.post(
  "/:id/score-invites",
  rateLimit({
    family: "v1.games.score-invites",
    limit: 20,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const senderId = c.get("userId");
    const game = z.string().uuid().safeParse(c.req.param("id"));
    if (!game.success) return err(c, "NOT_FOUND", "Game unavailable.");
    const parsed = await parseJsonBody(c, sendSchema);
    if (!parsed.ok) return parsed.response;
    const { recipientId, periodKey, updatedAt } = parsed.data;
    if (recipientId === senderId) return err(c, "VALIDATION", "Choose a friend.");
    const sent = await getDb().transaction(async (tx) => {
      // Serialize group creation with edits, clears and other invitations.
      const [row] = await tx
        .update(scores)
        .set({ playGroup: sql`coalesce(${scores.playGroup},gen_random_uuid())` })
        .where(
          and(
            eq(scores.userId, senderId),
            eq(scores.gameId, game.data),
            eq(scores.periodKey, periodKey),
            sql`${scores.entrySource} IS DISTINCT FROM 'crosspost'`,
            sql`date_trunc('milliseconds', ${scores.updatedAt}) = ${updatedAt}::timestamptz`,
            connected(sql`${senderId}::uuid`, sql`${recipientId}::uuid`),
            noScore(recipientId),
          ),
        )
        .returning({ playGroup: scores.playGroup });
      if (!row?.playGroup) return false;
      await tx
        .insert(invites)
        .values({
          senderId,
          recipientId,
          periodKey,
          gameId: game.data,
          playGroup: row.playGroup,
          ...requestOriginColumns(),
        })
        .onConflictDoNothing();
      return true;
    });
    return sent
      ? ok(c, { sent })
      : err(
          c,
          "CONFLICT",
          "Invite unavailable. Check your score and choose a friend who hasn’t posted yet.",
        );
  },
);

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
