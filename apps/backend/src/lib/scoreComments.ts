import { type SQL, sql } from "drizzle-orm";
import { gameScoreComments as comments, gameScores } from "../db/schema.js";

// Everyone who sees a reply must be connected to both participants. A block
// overrides even a friendship that's still present while a block is processed.
export function connected(a: SQL, b: SQL) {
  return sql`(${a} = ${b} OR (
    EXISTS (
      SELECT 1 FROM friendships f
      WHERE f.user_low = least(${a}, ${b}) AND f.user_high = greatest(${a}, ${b})
    ) AND ${unblocked(a, b)}
  ))`;
}

export function unblocked(a: SQL, b: SQL) {
  return sql`NOT EXISTS (
    SELECT 1 FROM user_blocks b
    WHERE (b.blocker_id = ${a} AND b.blocked_id = ${b})
       OR (b.blocker_id = ${b} AND b.blocked_id = ${a})
  )`;
}

export function visibleComment(viewerId: string | SQL) {
  const viewer = typeof viewerId === "string" ? sql`${viewerId}::uuid` : viewerId;
  const owner = sql`${comments.scoreUserId}`;
  const author = sql`${comments.authorId}`;
  return sql`${connected(viewer, owner)} AND ${connected(viewer, author)} AND ${connected(owner, author)}`;
}

export function visibleCommentCount(viewerId: string) {
  return sql<number>`(
    SELECT count(*)::int FROM ${comments}
    WHERE ${comments.gameId} = ${gameScores.gameId}
      AND ${comments.periodKey} = ${gameScores.periodKey}
      AND ${comments.scoreUserId} = ${gameScores.userId}
      AND ${visibleComment(viewerId)}
  )`;
}

// Both delivery and the inbox use the thread's cursor order. A participant's
// first remaining comment qualifies them for later replies, once per reply.
// Look up a single thread for push, or the viewer's own threads for the inbox.
export function scoreReplyNotifications(
  filter: { commentId: string } | { viewerId: string; since: string },
) {
  // Reduce repeated posts to one join per participant before evaluating
  // visibility. The home badge reads this even when the inbox isn't open.
  const participants =
    "commentId" in filter
      ? sql`(game_id, period_key, score_user_id) = (
        SELECT game_id, period_key, score_user_id FROM game_score_comments
        WHERE id = ${filter.commentId}::uuid
      )`
      : sql`author_id = ${filter.viewerId}::uuid`;
  const replies =
    "commentId" in filter
      ? sql`${comments.id} = ${filter.commentId}::uuid`
      : sql`${comments.createdAt} > ${filter.since}::timestamptz`;
  return sql`SELECT ${comments.id}, ${comments.gameId}, ${comments.periodKey},
      ${comments.scoreUserId}, ${comments.authorId}, ${comments.createdAt},
      prior.author_id AS recipient_id
    FROM ${comments}
    JOIN (
      SELECT DISTINCT ON (game_id, period_key, score_user_id, author_id)
        game_id, period_key, score_user_id, author_id, created_at, id
      FROM game_score_comments
      WHERE ${participants}
      ORDER BY game_id, period_key, score_user_id, author_id, created_at, id
    ) prior
      ON prior.game_id = ${comments.gameId}
      AND prior.period_key = ${comments.periodKey}
      AND prior.score_user_id = ${comments.scoreUserId}
      AND (prior.created_at, prior.id) < (${comments.createdAt}, ${comments.id})
    WHERE ${replies}
      AND prior.author_id <> ${comments.authorId}
      AND ${visibleComment(sql`prior.author_id`)}`;
}
