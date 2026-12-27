// Who the challenge menu lists (apps/highscore/CLAUDE.md → "Pokes and
// challenges client"): the viewer's friends who have NOT posted this game on the day,
// blocks excluded, in two sections — friends with the game in My Games, then
// friends without it — each sorted by distinct days they posted this game in
// the last 30, then distinct days they posted any game in the last 30, then
// name. Friends who have posted are on the board and are poked from their rows.

import type { ChallengeCandidate } from "@workshop/shared/games";
import { shiftPeriodKey } from "@workshop/shared/games";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { blockedIdsFor } from "./blocks.js";
import { friendsOf } from "./friends.js";
import { executeRows } from "./sql.js";

/** "The last 30 days", ending on (and including) the day asked about. */
const LOOKBACK_DAYS = 30;

interface CandidateRow {
  id: string;
  display_name: string | null;
  avatar_version: string | null;
  has_game: boolean;
  challenged: boolean;
  invited: boolean;
}

export async function loadChallengeCandidates(
  viewerId: string,
  gameId: string,
  periodKey: string,
): Promise<{ withGame: ChallengeCandidate[]; withoutGame: ChallengeCandidate[] }> {
  const [friendIds, blocked] = await Promise.all([friendsOf(viewerId), blockedIdsFor(viewerId)]);
  const ids = friendIds.filter((id) => !blocked.has(id));
  if (ids.length === 0) return { withGame: [], withoutGame: [] };

  const since = shiftPeriodKey(periodKey, -(LOOKBACK_DAYS - 1));
  // A score for a day can't be created before that day (period keys are the
  // client's local date, so give it two), which bounds the "any game" count
  // to the `game_scores (user_id, created_at)` index.
  const createdAfter = `${shiftPeriodKey(since, -2)}T00:00:00Z`;
  const idList = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = await executeRows<CandidateRow>(
    getDb(),
    sql`SELECT u.id, u.display_name, left(md5(u.avatar_key), 8) AS avatar_version,
        EXISTS (
          SELECT 1 FROM user_games ug WHERE ug.user_id = u.id AND ug.game_id = ${gameId}::uuid
        ) AS has_game,
        (SELECT count(DISTINCT s.period_key) FROM game_scores s
          WHERE s.game_id = ${gameId}::uuid AND s.user_id = u.id
            AND s.period_key BETWEEN ${since} AND ${periodKey})::int AS game_days,
        (SELECT count(DISTINCT s.period_key) FROM game_scores s
          WHERE s.user_id = u.id AND s.created_at >= ${createdAfter}::timestamptz
            AND s.period_key BETWEEN ${since} AND ${periodKey})::int AS any_days,
        EXISTS (
          SELECT 1 FROM game_nudges n
          WHERE n.sender_id = ${viewerId}::uuid AND n.period_key = ${periodKey}
            AND n.game_id = ${gameId}::uuid AND n.recipient_id = u.id
        ) AS challenged,
        EXISTS (
          SELECT 1 FROM score_invites i JOIN game_scores s
            ON s.game_id = i.game_id AND s.period_key = i.period_key
            AND s.user_id = i.sender_id AND s.play_group = i.play_group
          WHERE i.sender_id = ${viewerId}::uuid AND i.period_key = ${periodKey}
            AND i.game_id = ${gameId}::uuid AND i.recipient_id = u.id
        ) AS invited
      FROM users u
      WHERE u.id IN (${idList})
        AND NOT EXISTS (
          SELECT 1 FROM game_scores s
          WHERE s.game_id = ${gameId}::uuid AND s.user_id = u.id AND s.period_key = ${periodKey}
        )
      ORDER BY has_game DESC, game_days DESC, any_days DESC,
        lower(u.display_name) ASC NULLS LAST, u.id ASC`,
  );

  const withGame: ChallengeCandidate[] = [];
  const withoutGame: ChallengeCandidate[] = [];
  for (const r of rows) {
    const candidate: ChallengeCandidate = {
      id: r.id,
      displayName: r.display_name,
      avatarVersion: r.avatar_version,
      challenged: r.challenged,
      ...(r.invited && { invitedToScore: true }),
    };
    (r.has_game ? withGame : withoutGame).push(candidate);
  }
  return { withGame, withoutGame };
}
