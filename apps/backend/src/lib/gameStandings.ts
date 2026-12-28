// Standings for the Games surface: who the viewer can see, their scores for a
// period with reactions, and the viewer's own streaks. Shared by `GET /v1/games`
// (every game at once) and the score upsert (the one game just posted to, so
// the client can patch its list without refetching it).

import type {
  GameStandings,
  GameStandingsEntry,
  ScoreReactionSummary,
} from "@workshop/shared/games";
import { hasScoreCredit, RECENT_SCORE_DAYS, shiftPeriodKey } from "@workshop/shared/games";
import { rankEntries } from "@workshop/shared/ranking";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { type DbGame, gameScoreReactions, gameScores, users } from "../db/schema.js";
import { toIsoOrNull } from "./dates.js";
import { normalizeScoreDirection } from "./gameCatalog.js";
import { scoreCodeFields } from "./gameCodeService.js";
import { avatarVersionSql } from "./images.js";
import { isNudgeablePeriod } from "./nudges.js";
import {
  canViewScore,
  connected,
  hasTeammates,
  unblocked,
  visibleCommentCount,
} from "./scoreComments.js";
import { executeRows } from "./sql.js";
import { teachModeFor } from "./teach/gate.js";
import { scorePickFields } from "./teach/scores.js";

/** Map key for a single score `(gameId, scoreUserId)` within a period. */
export function reactionKey(gameId: string, scoreUserId: string): string {
  return `${gameId} ${scoreUserId}`;
}

/**
 * Reaction summaries for every score in `gameIds` on `periodKey`, keyed by
 * `reactionKey(gameId, scoreUserId)`. Solo reactions are friends-only.
 * Shared posts pool reactions across their audience. `viewerReacted`
 * flags the emoji holding the viewer's own current reaction.
 */
export async function loadReactionsForScores(
  viewerId: string,
  gameIds: string[],
  periodKey: string,
): Promise<Map<string, ScoreReactionSummary[]>> {
  const byScore = new Map<string, ScoreReactionSummary[]>();
  if (gameIds.length === 0) return byScore;
  const db = getDb();
  const viewer = sql`${viewerId}::uuid`;
  const reactor = sql`${gameScoreReactions.reactorUserId}`;
  const owner = sql`${gameScoreReactions.scoreUserId}`;
  const game = sql`${gameScoreReactions.gameId}`;
  const period = sql`${gameScoreReactions.periodKey}`;
  const rows = await db
    .select({
      gameId: gameScoreReactions.gameId,
      scoreUserId: gameScoreReactions.scoreUserId,
      reactorUserId: gameScoreReactions.reactorUserId,
      emoji: gameScoreReactions.emoji,
      displayName: users.displayName,
    })
    .from(gameScoreReactions)
    .leftJoin(users, eq(users.id, gameScoreReactions.reactorUserId))
    .where(
      and(
        inArray(gameScoreReactions.gameId, gameIds),
        eq(gameScoreReactions.periodKey, periodKey),
        canViewScore(viewer, game, period, owner),
        canViewScore(reactor, game, period, owner),
        unblocked(viewer, reactor),
        sql`(${connected(viewer, reactor)} OR ${hasTeammates(game, period, owner)})`,
      ),
    )
    .orderBy(asc(gameScoreReactions.createdAt));

  for (const r of rows) {
    const key = reactionKey(r.gameId, r.scoreUserId);
    const summaries = byScore.get(key) ?? [];
    let summary = summaries.find((s) => s.emoji === r.emoji);
    if (!summary) {
      summary = { emoji: r.emoji, count: 0, reactors: [], viewerReacted: false };
      summaries.push(summary);
    }
    summary.count += 1;
    summary.reactors.push({ userId: r.reactorUserId, displayName: r.displayName });
    if (r.reactorUserId === viewerId) summary.viewerReacted = true;
    byScore.set(key, summaries);
  }
  return byScore;
}

/**
 * Per-user profile-picture version for standings rows: the first 8 hex chars
 * of the picture key's md5 (`avatarVersionSql`), null for users without one.
 */
async function avatarVersionsFor(userIds: string[]): Promise<Map<string, string | null>> {
  const versions = new Map<string, string | null>();
  if (userIds.length === 0) return versions;
  const rows = await getDb()
    .select({
      id: users.id,
      version: avatarVersionSql,
    })
    .from(users)
    .where(inArray(users.id, userIds));
  for (const r of rows) versions.set(r.id, r.version);
  return versions;
}

export async function loadStandingsByGame(
  viewerId: string,
  gameIds: string[],
  periodKey: string,
): Promise<Map<string, GameStandingsEntry[]>> {
  const byGame = new Map<string, GameStandingsEntry[]>();
  if (gameIds.length === 0) return byGame;
  const db = getDb();
  const viewer = sql`${viewerId}::uuid`;
  // Teach v2 fields ride along only for a viewer who has it on.
  const teachOn = teachModeFor(viewerId) === "on";
  const rows = await db
    .select({
      gameId: gameScores.gameId,
      userId: gameScores.userId,
      scoreRaw: gameScores.scoreRaw,
      scoreValue: gameScores.scoreValue,
      parseStatus: gameScores.parseStatus,
      scoreSummary: gameScores.scoreSummary,
      updatedAt: gameScores.updatedAt,
      displayName: users.displayName,
      scoreSource: gameScores.scoreSource,
      pickAdjusted: gameScores.pickAdjusted,
      note: sql<
        string | null
      >`CASE WHEN NOT ${gameScores.noteFriendsOnly} OR ${connected(viewer, sql`${gameScores.userId}`)} THEN ${gameScores.note} END`,
      noteSpoiler: gameScores.noteSpoiler,
      direct: sql<boolean>`${connected(viewer, sql`${gameScores.userId}`)}`,
      commentCount: visibleCommentCount(viewerId),
      // Only a visible friend's current score can carry an invitation. The
      // unique (play_group, sender_id, recipient_id) index gives at most one.
      inviteId: sql<string | null>`CASE WHEN ${gameScores.playGroup} IS NOT NULL THEN (
        SELECT i.id FROM score_invites i
        WHERE i.play_group=${gameScores.playGroup} AND i.sender_id=${gameScores.userId}
          AND i.recipient_id=${viewerId}::uuid AND i.answered_at IS NULL
          AND ${connected(sql`i.sender_id`, sql`i.recipient_id`)}
          AND i.game_id=${gameScores.gameId} AND i.period_key=${gameScores.periodKey}
          AND NOT EXISTS (SELECT 1 FROM game_score_players own WHERE own.game_id=i.game_id
            AND own.period_key=i.period_key AND own.user_id=i.recipient_id)
      ) END`,
      pendingInvites: sql<GameStandingsEntry["pendingInvites"] | null>`
        CASE WHEN ${gameScores.playGroup} IS NOT NULL AND ${gameScores.userId}=${viewerId}::uuid THEN (
          SELECT json_agg(json_build_object('userId',i.recipient_id,'displayName',friend.display_name,
            'invitedAt',date_trunc('milliseconds',i.created_at))
            ORDER BY friend.display_name,i.recipient_id)
          FROM score_invites i JOIN users friend ON friend.id=i.recipient_id
          WHERE i.play_group=${gameScores.playGroup} AND i.sender_id=${gameScores.userId}
            AND i.answered_at IS NULL
            AND ${connected(sql`i.sender_id`, sql`i.recipient_id`)}
            AND NOT EXISTS (SELECT 1 FROM game_score_players own WHERE own.game_id=i.game_id
              AND own.period_key=i.period_key AND own.user_id=i.recipient_id)
        ) END`,
      // When the poster is a stranger the first teammate is the face of
      // this score. Keep acceptance order within each group of players.
      teammates: sql<GameStandingsEntry["playedWith"] | null>`(
        SELECT json_agg(json_build_object('userId',mate.user_id,'displayName',author.display_name)
          ORDER BY ${connected(viewer, sql`mate.user_id`)} DESC, mate.created_at, mate.user_id)
        FROM game_score_players mate JOIN users author ON author.id = mate.user_id
        WHERE mate.game_id = ${gameScores.gameId}
          AND mate.period_key = ${gameScores.periodKey}
          AND mate.owner_id = ${gameScores.userId}
          AND mate.user_id <> ${gameScores.userId}
          AND ${unblocked(sql`${viewerId}::uuid`, sql`mate.user_id`)}
      )`,
    })
    .from(gameScores)
    .leftJoin(users, eq(users.id, gameScores.userId))
    .where(
      and(
        inArray(gameScores.gameId, gameIds),
        eq(gameScores.periodKey, periodKey),
        canViewScore(
          viewer,
          sql`${gameScores.gameId}`,
          sql`${gameScores.periodKey}`,
          sql`${gameScores.userId}`,
        ),
      ),
    );

  // Include only the extra avatars that will appear in place of the poster.
  const avatarIds = new Set(rows.map((r) => r.userId));
  for (const row of rows) {
    if (!row.direct && row.teammates?.[0]) avatarIds.add(row.teammates[0].userId);
  }
  const avatarVersions = await avatarVersionsFor([...avatarIds]);
  for (const r of rows) {
    const entries = byGame.get(r.gameId) ?? [];
    const lead = !r.direct && r.teammates?.[0];
    if (lead) lead.avatarVersion = avatarVersions.get(lead.userId) ?? null;
    entries.push({
      userId: r.userId,
      displayName: r.displayName,
      avatarVersion: avatarVersions.get(r.userId) ?? null,
      scoreRaw: r.scoreRaw,
      scoreValue: r.scoreValue === null ? null : Number(r.scoreValue),
      ...scoreCodeFields(r),
      rank: null,
      updatedAt: toIsoOrNull(r.updatedAt),
      reactions: [],
      note: r.note,
      ...(r.note && r.noteSpoiler && { noteSpoiler: true }),
      commentCount: r.commentCount,
      ...(r.inviteId && isNudgeablePeriod(periodKey) && { inviteId: r.inviteId }),
      ...(r.pendingInvites && { pendingInvites: r.pendingInvites }),
      ...(!r.direct && { viaTeammate: true }),
      ...(r.teammates && { playedWith: r.teammates }),
      ...(teachOn ? scorePickFields(r) : {}),
    });
    byGame.set(r.gameId, entries);
  }

  // Decorate each score with its reactions (G2c). One batched read for the
  // whole period, joined back in-memory by `(gameId, scoreUserId)`. `rankEntries`
  // downstream spreads each entry, so the array survives ranking.
  const reactionsByScore = await loadReactionsForScores(viewerId, gameIds, periodKey);
  for (const [gameId, entries] of byGame) {
    for (const entry of entries) {
      entry.reactions = reactionsByScore.get(reactionKey(gameId, entry.userId)) ?? [];
    }
  }
  return byGame;
}

/**
 * How far back the streak query looks. A daily-game run longer than this is
 * exceptional; a streak that does exceed it is reported as the window length,
 * which is fine for what's ultimately a "keep playing" nudge.
 */
const STREAK_LOOKBACK_DAYS = 400;

/**
 * The viewer's consecutive-day play streak per game, as of `today`, keyed by
 * gameId; games with no live streak are omitted (the caller defaults them to 0).
 *
 * `computeGameStreak` (`@workshop/shared/games`) is the rule; the test checks
 * this query against it. It is counted in SQL because this runs on every
 * `GET /v1/games`, and sending each player's whole history out of the database
 * was its largest download. `n` is how many days ago a play was: the live run
 * starts at 0 or 1 and ends at the first gap.
 *
 * Only `today` is ever cast to a date. `period_key` holds whatever text a
 * client posted, so casting it could fail the request.
 */
export async function loadViewerStreaksByGame(
  viewerId: string,
  gameIds: string[],
  today: string,
): Promise<Map<string, number>> {
  if (gameIds.length === 0 || !isCalendarDay(today)) return new Map();
  const ids = sql.join(
    gameIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = await executeRows<{ game_id: string; streak: number }>(
    getDb(),
    sql`
      WITH days AS (
        SELECT n, to_char((${today}::date - n)::timestamp, 'YYYY-MM-DD') AS day
        FROM generate_series(0, ${STREAK_LOOKBACK_DAYS}::int) AS n
      ), played AS (
        SELECT s.game_id, days.n,
               MIN(days.n) OVER (PARTITION BY s.game_id) AS latest,
               ROW_NUMBER() OVER (PARTITION BY s.game_id ORDER BY days.n) - 1 AS plays_since
        FROM game_score_players s
        JOIN days ON days.day = s.period_key
        WHERE s.user_id = ${viewerId}
          AND s.game_id IN (${ids})
          AND s.period_key BETWEEN ${shiftPeriodKey(today, -STREAK_LOOKBACK_DAYS)} AND ${today}
      )
      SELECT game_id, COUNT(*)::int AS streak
      FROM played
      WHERE latest <= 1 AND n - latest = plays_since
      GROUP BY game_id
    `,
  );
  return new Map(rows.map((r) => [r.game_id, Number(r.streak)]));
}

/** `period` in a request can be any short text; only a real day has a streak. */
function isCalendarDay(key: string): boolean {
  const before = shiftPeriodKey(key, -1);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) && before !== key && shiftPeriodKey(before, 1) === key;
}

export interface ViewerGameActivity {
  /** Days with a score in the last `RECENT_SCORE_DAYS`, counting `today`. */
  recentScoreCount: number;
  /** The day of the latest score. */
  lastPlayedOn: string;
}

/**
 * What Manage library sorts by: how often the viewer posted lately and when
 * they last did, per game; a game they never posted in is omitted. This runs
 * on every `GET /v1/games`, so the cost must not grow with a player's history:
 * per game, the count reads only the window and the latest day only one row,
 * both from the primary key (game, user, day). The latest day has no upper
 * bound: a score for a day the viewer's clock has not reached (they flew west)
 * is still their latest.
 */
export async function loadViewerActivityByGame(
  viewerId: string,
  gameIds: string[],
  today: string,
): Promise<Map<string, ViewerGameActivity>> {
  const byGame = new Map<string, ViewerGameActivity>();
  if (gameIds.length === 0) return byGame;
  const since = shiftPeriodKey(today, 1 - RECENT_SCORE_DAYS);
  const ids = sql.join(
    gameIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = await executeRows<{
    game_id: string;
    recent_score_count: number;
    last_played_on: string | null;
  }>(
    getDb(),
    sql`
      SELECT mine.game_id,
             (SELECT COUNT(*)::int
              FROM game_score_players s
              WHERE s.game_id = mine.game_id
                AND s.user_id = ${viewerId}
                AND s.period_key BETWEEN ${since} AND ${today}) AS recent_score_count,
             (SELECT s.period_key
              FROM game_score_players s
              WHERE s.game_id = mine.game_id
                AND s.user_id = ${viewerId}
              ORDER BY s.period_key DESC
              LIMIT 1) AS last_played_on
      FROM unnest(ARRAY[${ids}]) AS mine(game_id)
    `,
  );
  for (const r of rows) {
    if (r.last_played_on === null) continue;
    byGame.set(r.game_id, {
      recentScoreCount: Number(r.recent_score_count),
      lastPlayedOn: r.last_played_on,
    });
  }
  return byGame;
}

/**
 * One game's standings block as `GET /v1/games` would build it — ranked
 * entries, whether the viewer has played, their streak — for `periodKey`.
 * Returned with a score post so the client can write the server's own
 * ranking into its cached list instead of refetching every game.
 */
export async function loadGameStandings(
  viewerId: string,
  game: Pick<DbGame, "id" | "scoreDirection">,
  periodKey: string,
): Promise<GameStandings> {
  const [standingsByGame, streaksByGame] = await Promise.all([
    loadStandingsByGame(viewerId, [game.id], periodKey),
    loadViewerStreaksByGame(viewerId, [game.id], periodKey),
  ]);
  const entries = rankEntries(
    standingsByGame.get(game.id) ?? [],
    normalizeScoreDirection(game.scoreDirection),
  );
  return {
    periodKey,
    entries,
    viewerHasPlayed: entries.some((e) => hasScoreCredit(e, viewerId)),
    viewerStreak: streaksByGame.get(game.id) ?? 0,
  };
}
