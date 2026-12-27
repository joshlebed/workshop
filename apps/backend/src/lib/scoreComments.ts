import { and, eq, type SQL, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  gameScoreComments as comments,
  gameScores,
  gameScorePlayers as players,
} from "../db/schema.js";

// Direct relationship for invitations and private conversations.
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

/** A friend of any credited player may see the score. A block with
 * the owner always wins, including when a different player is a friend. */
export function canViewScore(viewer: SQL, game: SQL, period: SQL, owner: SQL) {
  return sql`(${unblocked(viewer, owner)} AND EXISTS (
    SELECT 1 FROM game_score_players audience
    WHERE (audience.game_id,audience.period_key,audience.owner_id) = (${game},${period},${owner})
      AND ${connected(viewer, sql`audience.user_id`)}
  ))`;
}

/** Also resolves old links to an accepted player's former score. */
export async function visibleScore(
  viewerId: string,
  gameId: string,
  periodKey: string,
  userId: string,
) {
  const viewer = sql`${viewerId}::uuid`;
  const [score] = await getDb()
    .select({
      ownerId: players.ownerId,
      credited: sql<boolean>`EXISTS (SELECT 1 FROM game_score_players mine WHERE
      (mine.game_id,mine.period_key,mine.owner_id,mine.user_id) =
      (${gameId}::uuid,${periodKey},game_score_players.owner_id,${viewer}))`,
    })
    .from(players)
    .where(
      and(
        eq(players.gameId, gameId),
        eq(players.periodKey, periodKey),
        eq(players.userId, userId),
        unblocked(viewer, sql`${players.userId}`),
        canViewScore(
          viewer,
          sql`${players.gameId}`,
          sql`${players.periodKey}`,
          sql`${players.ownerId}`,
        ),
      ),
    );
  return score;
}

export function hasTeammates(game: SQL, period: SQL, owner: SQL) {
  return sql`EXISTS (SELECT 1 FROM game_score_players p
    WHERE (p.game_id,p.period_key,p.owner_id)=(${game},${period},${owner})
      AND p.user_id<>p.owner_id)`;
}

export function visibleComment(viewerId: string | SQL) {
  const viewer = typeof viewerId === "string" ? sql`${viewerId}::uuid` : viewerId;
  const owner = sql`${comments.scoreUserId}`;
  const author = sql`${comments.authorId}`;
  const original = sql`coalesce(${comments.originalOwnerId},${owner})`;
  const access = (actor: SQL) =>
    canViewScore(actor, sql`${comments.gameId}`, sql`${comments.periodKey}`, owner);
  // Replies posted before a collaboration (or on older clients) retain
  // their original mutual-friends boundary, even after migration.
  return sql`(${access(viewer)} AND ${access(author)} AND ${unblocked(viewer, author)}
    AND ((${comments.shared} AND ${hasTeammates(sql`${comments.gameId}`, sql`${comments.periodKey}`, owner)}) OR
      (${connected(viewer, original)} AND ${connected(viewer, author)} AND ${connected(original, author)})))`;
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
      AND ${connected(sql`prior.author_id`, sql`${comments.authorId}`)}
      AND ${visibleComment(sql`prior.author_id`)}`;
}
