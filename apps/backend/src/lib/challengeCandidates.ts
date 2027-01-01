// Who the challenge menu lists (apps/highscore/CLAUDE.md → "Pokes and
// challenges client"): the viewer's friends who have NOT posted this game on the day,
// blocks excluded, in two sections — friends with the game in My Games, then
// friends without it — each sorted by distinct days they posted this game in
// the last 30, then distinct days they posted any game in the last 30, then
// name. Friends who have posted are on the board and are poked from their rows.

import type { ChallengeCandidate, PokesPerson } from "@workshop/shared/games";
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
}

export async function loadChallengeCandidates(
  viewerId: string,
  gameId: string,
  periodKey: string,
): Promise<{ withGame: ChallengeCandidate[]; withoutGame: ChallengeCandidate[] }> {
  const withGame: ChallengeCandidate[] = [];
  const withoutGame: ChallengeCandidate[] = [];
  for (const r of await candidateRows(viewerId, gameId, periodKey, "challenge")) {
    const candidate = { ...person(r), challenged: r.challenged };
    (r.has_game ? withGame : withoutGame).push(candidate);
  }
  return { withGame, withoutGame };
}

function person(r: CandidateRow): PokesPerson {
  return { id: r.id, displayName: r.display_name, avatarVersion: r.avatar_version };
}

/** A URL-only draft may not have a game ID yet. */
export async function loadScoreInviteCandidates(
  viewerId: string,
  gameId: string | null,
  periodKey: string,
): Promise<PokesPerson[]> {
  return (await candidateRows(viewerId, gameId, periodKey, "invite")).map(person);
}

async function candidateRows(
  viewerId: string,
  gameId: string | null,
  periodKey: string,
  purpose: "challenge" | "invite",
): Promise<CandidateRow[]> {
  const [friendIds, blocked] = await Promise.all([friendsOf(viewerId), blockedIdsFor(viewerId)]);
  const ids = friendIds.filter((id) => !blocked.has(id));
  if (ids.length === 0) return [];

  const since = shiftPeriodKey(periodKey, -(LOOKBACK_DAYS - 1));
  // A score for a day can't be created before that day (period keys are the
  // client's local date, so give it two), which bounds the "any game" count
  // to the `game_score_players (user_id, created_at)` index.
  const createdAfter = `${shiftPeriodKey(since, -2)}T00:00:00Z`;
  const idList = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  // Count each accepted result once regardless of who posted it. Separate
  // scores on the same day have different owners and never count together.
  const teammates =
    purpose === "invite"
      ? sql`
    LEFT JOIN (
      SELECT teammate.user_id, count(*) AS shared_scores
      FROM game_score_players mine
      JOIN game_score_players teammate USING (game_id, owner_id, period_key)
      WHERE mine.user_id = ${viewerId}::uuid AND teammate.user_id <> mine.user_id
      GROUP BY teammate.user_id
    ) history ON history.user_id = u.id`
      : sql``;
  const historyOrder = purpose === "invite" ? sql`history.shared_scores DESC NULLS LAST,` : sql``;
  return executeRows<CandidateRow>(
    getDb(),
    sql`SELECT u.id, u.display_name, left(md5(u.avatar_key), 8) AS avatar_version,
        EXISTS (
          SELECT 1 FROM user_games ug WHERE ug.user_id = u.id AND ug.game_id = ${gameId}::uuid
        ) AS has_game,
        (SELECT count(DISTINCT s.period_key) FROM game_score_players s
          WHERE s.game_id = ${gameId}::uuid AND s.user_id = u.id
            AND s.period_key BETWEEN ${since} AND ${periodKey})::int AS game_days,
        (SELECT count(DISTINCT s.period_key) FROM game_score_players s
          WHERE s.user_id = u.id AND s.created_at >= ${createdAfter}::timestamptz
            AND s.period_key BETWEEN ${since} AND ${periodKey})::int AS any_days,
        EXISTS (
          SELECT 1 FROM game_nudges n
          WHERE n.sender_id = ${viewerId}::uuid AND n.period_key = ${periodKey}
            AND n.game_id = ${gameId}::uuid AND n.recipient_id = u.id
        ) AS challenged
      FROM users u
      ${teammates}
      WHERE u.id IN (${idList})
        AND NOT EXISTS (
          SELECT 1 FROM game_score_players s
          WHERE s.game_id = ${gameId}::uuid AND s.user_id = u.id AND s.period_key = ${periodKey}
        )
      ORDER BY ${historyOrder} has_game DESC, game_days DESC, any_days DESC,
        lower(u.display_name) ASC NULLS LAST, u.id ASC`,
  );
}
