// The anonymous daily global best: one number per game and puzzle day, across
// every player who opted in, friends or not (docs/decisions.md).
//
// Rules enforced here, never by a client:
//   - Nothing counts by default. A score counts only while the opt-in stamped
//     on it (`game_scores.global_consent_id`) is its player's current one, so
//     scores from before the opt-in stay with friends and opting out takes
//     every score back at once.
//   - The answer is a number. No ids, names, dates, tie or player counts leave
//     this module, and no best is given below `GLOBAL_BEST_MIN_PLAYERS`.
//   - Everyone gets the same number. Filtering it by the viewer's friends or
//     blocks would let someone block a player and watch the number move.
//   - Scores are self-reported. Only a value the game's own parser read
//     counts: never a loss, an unread share, a player's own pick or the old
//     "first number in the text" guess.

import {
  GLOBAL_BEST_MIN_PLAYERS,
  type GlobalBest,
  type GlobalBestSettings,
  type UpdateGlobalBestRequest,
} from "@workshop/shared/games";
import { and, eq, type SQL, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { type DbGame, gameScores, globalScoreConsents } from "../db/schema.js";
import { catalogEntryForKey, normalizeScoreDirection } from "./gameCatalog.js";
import { requestOriginColumns } from "./requestContext.js";
import type { DbClient } from "./sql.js";

/** The player's current opt-in, read inside the statement that stamps a score. */
export function currentConsentId(userId: string): SQL {
  return sql`(SELECT ${globalScoreConsents.id} FROM ${globalScoreConsents} WHERE ${globalScoreConsents.userId} = ${userId})`;
}

/**
 * The global best of `game` on `periodKey`, with the viewer's own choice.
 * Undefined for a game nothing can read a score from. One statement, over the
 * rows `game_scores_game_period_idx` finds for that game and day.
 */
export async function loadGlobalBest(
  viewerId: string,
  game: Pick<DbGame, "id" | "gameKey" | "scoreDirection" | "parseCode">,
  periodKey: string,
  db: DbClient = getDb(),
): Promise<GlobalBest | undefined> {
  const registryGame = !!catalogEntryForKey(game.gameKey)?.spec;
  if (!registryGame && game.parseCode === null) return undefined;
  // A row with no source was read by the registry spec, or guessed.
  const readByParser = registryGame
    ? sql`${gameScores.scoreSource} IS DISTINCT FROM 'picked'`
    : sql`${gameScores.scoreSource} = 'parsed'`;
  // `abs(…) < 'Infinity'` also drops NaN, which Postgres sorts above every number.
  const counts = sql`${readByParser}
    AND ${gameScores.scoreValue} IS NOT NULL
    AND abs(${gameScores.scoreValue}) < 'Infinity'::numeric
    AND coalesce(${gameScores.parseStatus}, 'score') = 'score'`;
  const best =
    normalizeScoreDirection(game.scoreDirection) === "asc"
      ? sql`min(${gameScores.scoreValue})`
      : sql`max(${gameScores.scoreValue})`;
  const [row] = await db
    .select({
      scoreValue: sql<
        string | null
      >`CASE WHEN count(*) FILTER (WHERE ${counts}) >= ${GLOBAL_BEST_MIN_PLAYERS}
        THEN ${best} FILTER (WHERE ${counts}) END`,
      sharing: sql<boolean>`${currentConsentId(viewerId)} IS NOT NULL`,
      scoreShared: sql<boolean>`coalesce(bool_or(${gameScores.userId} = ${viewerId}), false)`,
    })
    .from(gameScores)
    .innerJoin(
      globalScoreConsents,
      and(
        eq(globalScoreConsents.userId, gameScores.userId),
        eq(globalScoreConsents.id, gameScores.globalConsentId),
      ),
    )
    .where(and(eq(gameScores.gameId, game.id), eq(gameScores.periodKey, periodKey)));
  if (!row) return undefined;
  return {
    scoreValue: row.scoreValue === null ? null : Number(row.scoreValue),
    sharing: row.sharing,
    scoreShared: row.scoreShared,
  };
}

export async function loadGlobalBestSettings(userId: string): Promise<GlobalBestSettings> {
  const [row] = await getDb()
    .select({ id: globalScoreConsents.id })
    .from(globalScoreConsents)
    .where(eq(globalScoreConsents.userId, userId))
    .limit(1);
  return { sharing: row !== undefined };
}

/**
 * Opt in or out. Opting in counts posts from now on, plus the one score the
 * player was looking at when they agreed, if they named it. Opting in again
 * while in keeps the same opt-in.
 */
export async function setGlobalBestSharing(
  userId: string,
  { sharing, score }: UpdateGlobalBestRequest,
): Promise<GlobalBestSettings> {
  const db = getDb();
  if (!sharing) {
    await db.delete(globalScoreConsents).where(eq(globalScoreConsents.userId, userId));
    return { sharing: false };
  }
  await db.transaction(async (tx) => {
    await tx
      .insert(globalScoreConsents)
      .values({ userId, ...requestOriginColumns() })
      .onConflictDoNothing();
    if (!score) return;
    await tx
      .update(gameScores)
      .set({ globalConsentId: currentConsentId(userId) })
      .where(
        and(
          eq(gameScores.gameId, score.gameId),
          eq(gameScores.userId, userId),
          eq(gameScores.periodKey, score.periodKey),
        ),
      );
  });
  return { sharing: true };
}
