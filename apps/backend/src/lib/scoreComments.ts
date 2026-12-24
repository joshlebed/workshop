import { type SQL, sql } from "drizzle-orm";
import { gameScoreComments as comments, gameScores } from "../db/schema.js";

// Everyone who sees a reply must be connected to both participants. A block
// overrides even a friendship that's still present while a block is processed.
export function connected(a: SQL, b: SQL) {
  return sql`(${a} = ${b} OR (
    EXISTS (
      SELECT 1 FROM friendships f
      WHERE f.user_low = least(${a}, ${b}) AND f.user_high = greatest(${a}, ${b})
    ) AND NOT EXISTS (
      SELECT 1 FROM user_blocks b
      WHERE (b.blocker_id = ${a} AND b.blocked_id = ${b})
         OR (b.blocker_id = ${b} AND b.blocked_id = ${a})
    )
  ))`;
}

export function visibleComment(viewerId: string) {
  const viewer = sql`${viewerId}::uuid`;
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
