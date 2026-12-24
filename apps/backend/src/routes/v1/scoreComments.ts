import {
  commentCursorSchema,
  SCORE_COMMENT_LIMIT,
  type ScoreCommentsPage,
} from "@workshop/shared/scoreComments";
import { and, desc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { gameScoreComments as comments, gameScores, users } from "../../db/schema.js";
import {
  containsObjectionableContent,
  OBJECTIONABLE_CONTENT_MESSAGE,
} from "../../lib/contentFilter.js";
import { toIsoString } from "../../lib/dates.js";
import { avatarVersionSql } from "../../lib/images.js";
import { parseJsonBody } from "../../lib/request.js";
import { requestOriginColumns } from "../../lib/requestContext.js";
import { err, ok } from "../../lib/response.js";
import { connected, visibleComment } from "../../lib/scoreComments.js";
import { cleanScoreNote } from "../../lib/scoreNotes.js";
import { sendScoreReplyPush } from "../../lib/scoreReplyPush.js";
import { periodKeySchema } from "../../lib/scoreSchemas.js";
import { rateLimit } from "../../middleware/rate-limit.js";

const threadPath = "/:id/scores/:periodKey/:ownerId/comments";
const threadSchema = z.object({
  id: z.string().uuid(),
  ownerId: z.string().uuid(),
  periodKey: periodKeySchema,
});
const createSchema = z.object({
  body: z.string().max(1000),
  spoiler: z.boolean().default(false),
  requestId: z.string().min(8).max(80),
});
const pageSize = 30;
export const scoreCommentRoutes = new Hono();

function inThread({ id, ownerId, periodKey }: z.infer<typeof threadSchema>) {
  return and(
    eq(comments.gameId, id),
    eq(comments.periodKey, periodKey),
    eq(comments.scoreUserId, ownerId),
  );
}

scoreCommentRoutes.use(threadPath, async (c, next) => {
  const params = threadSchema.safeParse(c.req.param());
  if (!params.success) return err(c, "NOT_FOUND", "Score unavailable.");
  const { id, ownerId, periodKey } = params.data;
  const [score] = await getDb()
    .select({ id: gameScores.userId })
    .from(gameScores)
    .where(
      and(
        eq(gameScores.gameId, id),
        eq(gameScores.periodKey, periodKey),
        eq(gameScores.userId, ownerId),
        connected(sql`${c.get("userId")}::uuid`, sql`${gameScores.userId}`),
      ),
    );
  if (!score) return err(c, "NOT_FOUND", "Score unavailable.");
  await next();
});

scoreCommentRoutes.get(threadPath, async (c) => {
  const viewer = c.get("userId");
  const query = c.req.query();
  const before = commentCursorSchema.safeParse(query);
  if (!before.success && (query.at !== undefined || query.id !== undefined))
    return err(c, "VALIDATION", "Invalid reply cursor.");
  const rows = await getDb()
    .select({
      total: before.success ? sql<number | null>`null` : sql<number | null>`count(*) over ()::int`,
      id: comments.id,
      authorId: comments.authorId,
      displayName: users.displayName,
      avatarVersion: avatarVersionSql,
      body: comments.body,
      spoiler: comments.spoiler,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .innerJoin(users, eq(users.id, comments.authorId))
    .where(
      and(
        inThread(c.req.param()),
        visibleComment(viewer),
        before.success
          ? sql`(${comments.createdAt},${comments.id}) < (${before.data.at}::timestamptz,${before.data.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(comments.createdAt), desc(comments.id))
    .limit(pageSize + 1);
  const page = rows
    .slice(0, pageSize)
    .reverse()
    .map(({ total: _, ...r }) => ({ ...r, createdAt: toIsoString(r.createdAt) }));
  const first = page[0];
  return ok(c, {
    comments: page,
    total: before.success ? undefined : (rows[0]?.total ?? 0),
    older: rows.length > pageSize && first ? { at: first.createdAt, id: first.id } : null,
  } satisfies ScoreCommentsPage);
});

scoreCommentRoutes.post(
  threadPath,
  rateLimit({
    family: "v1.games.comments",
    limit: 60,
    windowSec: 3600,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const parsed = await parseJsonBody(c, createSchema);
    if (!parsed.ok) return parsed.response;
    const body = cleanScoreNote(parsed.data.body);
    if (!body || Array.from(body).length > SCORE_COMMENT_LIMIT)
      return err(c, "VALIDATION", `Use 1–${SCORE_COMMENT_LIMIT} characters.`);
    if (containsObjectionableContent(body))
      return err(c, "VALIDATION", OBJECTIONABLE_CONTENT_MESSAGE);
    const { id, periodKey, ownerId } = c.req.param();
    const authorId = c.get("userId");
    const requestId = parsed.data.requestId;
    const [created] = await getDb()
      .insert(comments)
      .values({
        gameId: id,
        scoreUserId: ownerId,
        periodKey,
        authorId,
        body,
        spoiler: parsed.data.spoiler,
        requestId,
        ...requestOriginColumns(),
      })
      .onConflictDoNothing()
      .returning({ id: comments.id });
    if (!created) {
      const [retry] = await getDb()
        .select({ id: comments.id })
        .from(comments)
        .where(
          and(
            inThread(c.req.param()),
            eq(comments.authorId, authorId),
            eq(comments.requestId, requestId),
            eq(comments.body, body),
            eq(comments.spoiler, parsed.data.spoiler),
          ),
        );
      if (!retry) return err(c, "CONFLICT", "Reply has already been sent.");
    } else if (!c.get("impersonatorUserId")) {
      await sendScoreReplyPush(created.id);
    }
    return ok(c, { ok: true }, created ? 201 : 200);
  },
);

// Authors can still remove their own words after a friendship ends.
scoreCommentRoutes.delete(`${threadPath}/:commentId`, async (c) => {
  const parsed = threadSchema.extend({ commentId: z.string().uuid() }).safeParse(c.req.param());
  if (!parsed.success) return err(c, "NOT_FOUND", "Reply unavailable.");
  const [deleted] = await getDb()
    .delete(comments)
    .where(
      and(
        inThread(parsed.data),
        eq(comments.id, parsed.data.commentId),
        eq(comments.authorId, c.get("userId")),
      ),
    )
    .returning({ id: comments.id });
  if (!deleted) return err(c, "NOT_FOUND", "Reply unavailable.");
  return ok(c, { ok: true });
});
