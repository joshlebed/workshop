// Moderation surface (App Store Review Guideline 1.2): block abusive users and
// report objectionable content. Mounted at `/v1`; every route needs a session.
//
// Block semantics — `POST /v1/users/:id/block`:
//   1. records `user_blocks(blocker → blocked)` (idempotent),
//   2. removes the `friendships` edge and any pending directed request between
//      the pair, so the blocked user's scores leave the blocker's leaderboards
//      on the next fetch. A block also ends shared credit between a
//      poster and a teammate (see canViewScore in lib/scoreComments.ts).
//   3. pings #workshop-admin — Apple wants blocks to reach the developer.
//   Every friend-forming path (`routes/v1/friends.ts`) refuses while a block
//   exists in either direction, so the pair can't quietly re-friend.
//
// Report semantics — `POST /v1/reports`: stores a `content_reports` row with a
// snapshot of the offending text and pings #workshop-admin. The operator acts
// within 24h via docs/moderation-runbook.md (`pnpm admin:eject`).

import type { BlockedUsersResponse, CreateReportResponse } from "@workshop/shared/moderation";
import { and, desc, eq, or } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import {
  contentReports,
  friendRequests,
  gameScoreComments,
  gameScores,
  gameScorePlayers as players,
  userBlocks,
  users,
} from "../../db/schema.js";
import { toIsoString } from "../../lib/dates.js";
import { removeFriendship } from "../../lib/friends.js";
import { notifyContentReport, notifyUserBlocked } from "../../lib/opsNotifications.js";
import { parseJsonBody } from "../../lib/request.js";
import { err, ok } from "../../lib/response.js";
import { visibleComment } from "../../lib/scoreComments.js";
import { periodKeySchema } from "../../lib/scoreSchemas.js";
import { requireAuth } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rate-limit.js";

const uuidSchema = z.string().uuid();

const createReportSchema = z
  .object({
    targetUserId: uuidSchema,
    contentKind: z.enum(["profile", "score", "comment"]),
    commentId: uuidSchema.optional(),
    reason: z.enum(["abusive", "offensive", "spam", "other"]),
    details: z
      .string()
      .transform((s) => s.trim())
      .pipe(z.string().max(500, "details too long"))
      .optional(),
    gameId: uuidSchema.optional(),
    periodKey: periodKeySchema.optional(),
  })
  .refine((v) => v.contentKind !== "comment" || v.commentId, {
    message: "comment reports need commentId",
  })
  .refine((v) => v.contentKind !== "score" || (v.gameId && v.periodKey), {
    message: "score reports need gameId and periodKey",
  });

export const moderationRoutes = new Hono();
// Mounted at `/v1` (app.ts), so a blanket `use("*", requireAuth)` here would
// also gate every anonymous `/v1` route registered after it (share-link
// previews, game-share resolve, webhooks). Attach auth per route instead.

// --- POST /v1/users/:id/block ---

moderationRoutes.post(
  "/users/:id/block",
  requireAuth,
  rateLimit({
    family: "v1.users.block",
    limit: 60,
    windowSec: 3600,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const target = uuidSchema.safeParse(c.req.param("id"));
    if (!target.success) return err(c, "NOT_FOUND", "user not found");
    if (target.data === userId) return err(c, "VALIDATION", "you can't block yourself");

    const db = getDb();
    const [exists] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, target.data))
      .limit(1);
    if (!exists) return err(c, "NOT_FOUND", "user not found");

    const inserted = await db
      .insert(userBlocks)
      .values({ blockerId: userId, blockedId: target.data })
      .onConflictDoNothing()
      .returning({ blockerId: userBlocks.blockerId });
    await removeFriendship(userId, target.data);
    // A block ends sharing between the owner and that player. Other
    // participants retain their credit, as does the original poster.
    await db
      .delete(players)
      .where(
        or(
          and(eq(players.ownerId, userId), eq(players.userId, target.data)),
          and(eq(players.ownerId, target.data), eq(players.userId, userId)),
        ),
      );
    await db.delete(friendRequests).where(
      and(
        eq(friendRequests.status, "pending"),
        // Both directions; `or` spelled out so the partial index is usable.
        eq(friendRequests.inviterId, userId),
        eq(friendRequests.inviteeId, target.data),
      ),
    );
    await db
      .delete(friendRequests)
      .where(
        and(
          eq(friendRequests.status, "pending"),
          eq(friendRequests.inviterId, target.data),
          eq(friendRequests.inviteeId, userId),
        ),
      );
    if (inserted.length > 0) await notifyUserBlocked(userId, target.data);
    return ok(c, { ok: true }, inserted.length > 0 ? 201 : 200);
  },
);

// --- DELETE /v1/users/:id/block — unblock (friendship is NOT restored) ---

moderationRoutes.delete("/users/:id/block", requireAuth, async (c) => {
  const userId = c.get("userId");
  const target = uuidSchema.safeParse(c.req.param("id"));
  if (!target.success) return err(c, "NOT_FOUND", "user not found");
  await getDb()
    .delete(userBlocks)
    .where(and(eq(userBlocks.blockerId, userId), eq(userBlocks.blockedId, target.data)));
  return ok(c, { ok: true });
});

// --- GET /v1/users/me/blocks — who I've blocked, newest first ---

moderationRoutes.get("/users/me/blocks", requireAuth, async (c) => {
  const userId = c.get("userId");
  const rows = await getDb()
    .select({
      userId: userBlocks.blockedId,
      displayName: users.displayName,
      createdAt: userBlocks.createdAt,
    })
    .from(userBlocks)
    .innerJoin(users, eq(users.id, userBlocks.blockedId))
    .where(eq(userBlocks.blockerId, userId))
    .orderBy(desc(userBlocks.createdAt));
  const response: BlockedUsersResponse = {
    blocked: rows.map((r) => ({
      userId: r.userId,
      displayName: r.displayName,
      blockedAt: toIsoString(r.createdAt),
    })),
  };
  return ok(c, response);
});

// --- POST /v1/reports ---

moderationRoutes.post(
  "/reports",
  requireAuth,
  rateLimit({
    family: "v1.reports.create",
    limit: 30,
    windowSec: 3600,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const parsed = await parseJsonBody(c, createReportSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    if (body.targetUserId === userId) return err(c, "VALIDATION", "you can't report yourself");

    const db = getDb();
    const [target] = await db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(eq(users.id, body.targetUserId))
      .limit(1);
    if (!target) return err(c, "NOT_FOUND", "user not found");

    // Snapshot what was reported so the operator can judge it even if the
    // author edits or clears it before the review.
    let snapshot: string | null = target.displayName;
    let gameId = body.contentKind === "score" ? body.gameId : null;
    let periodKey = body.contentKind === "score" ? body.periodKey : null;
    if (body.contentKind === "comment" && body.commentId) {
      const [comment] = await db
        .select({
          gameId: gameScoreComments.gameId,
          periodKey: gameScoreComments.periodKey,
          body: gameScoreComments.body,
        })
        .from(gameScoreComments)
        .where(
          and(
            eq(gameScoreComments.id, body.commentId),
            eq(gameScoreComments.authorId, body.targetUserId),
            visibleComment(userId),
          ),
        );
      if (!comment) return err(c, "NOT_FOUND", "Reply unavailable.");
      snapshot = comment.body;
      gameId = comment.gameId;
      periodKey = comment.periodKey;
    }
    if (body.contentKind === "score" && body.gameId && body.periodKey) {
      const [score] = await db
        .select({ scoreRaw: gameScores.scoreRaw, note: gameScores.note })
        .from(gameScores)
        .where(
          and(
            eq(gameScores.gameId, body.gameId),
            eq(gameScores.userId, body.targetUserId),
            eq(gameScores.periodKey, body.periodKey),
          ),
        )
        .limit(1);
      // A player's note is shown beside the score, so it is part of what was reported.
      snapshot = score
        ? score.note
          ? `${score.scoreRaw}\nNote: ${score.note}`
          : score.scoreRaw
        : null;
    }

    const [row] = await db
      .insert(contentReports)
      .values({
        reporterId: userId,
        targetUserId: body.targetUserId,
        contentKind: body.contentKind,
        reason: body.reason,
        details: body.details || null,
        gameId,
        periodKey,
        commentId: body.contentKind === "comment" ? body.commentId : null,
        contentSnapshot: snapshot,
      })
      .returning({ id: contentReports.id });
    if (!row) return err(c, "INTERNAL", "report insert returned no row");

    await notifyContentReport(userId, body.targetUserId, body.contentKind, body.reason, snapshot);
    const response: CreateReportResponse = { reportId: row.id };
    return ok(c, response, 201);
  },
);
