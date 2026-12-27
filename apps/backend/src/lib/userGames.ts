import type { PlayedBeforeGame } from "@workshop/shared/games";
import { and, asc, desc, eq, notInArray, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { gameScorePlayers, games, userGames } from "../db/schema.js";
import { appendUserGamePosition } from "./gamePositions.js";
import { gameShapeColumns, toGameShape } from "./gameShapes.js";
import { recordGameMilestones } from "./milestones.js";
import type { DbClient } from "./sql.js";

/**
 * Append a game to My Games; keeps the existing row and position if present.
 * `created` is true only when a new row was inserted (vs already present), so
 * callers can ping ops on a genuine add and skip idempotent re-adds. A new
 * row records the first / third-game milestones (every add path comes here).
 */
export async function addToMyGames(
  userId: string,
  gameId: string,
  db: DbClient = getDb(),
): Promise<{ position: number | null; addedAt: Date; created: boolean }> {
  const position = await appendUserGamePosition(userId, db);
  const [inserted] = await db
    .insert(userGames)
    .values({ userId, gameId, position })
    .onConflictDoNothing()
    .returning();
  if (inserted) {
    await recordGameMilestones(userId, gameId, db);
    return { position: inserted.position, addedAt: inserted.addedAt, created: true };
  }

  const [existing] = await db
    .select()
    .from(userGames)
    .where(and(eq(userGames.userId, userId), eq(userGames.gameId, gameId)))
    .limit(1);
  if (!existing) throw new Error("user_games upsert failed");
  return { position: existing.position, addedAt: existing.addedAt, created: false };
}

/**
 * Put a game back in My Games where it was: the undo of a removal. The caller
 * sends the `position` and `addedAt` its removed row carried, so the game
 * returns to its place and keeps its date added (a plain add would append it
 * as new). A date in the future is read as now. Keeps the existing row when
 * the game is already there. A new row passes through the same milestone
 * writer as an add, which is a no-op for anyone who had the game before.
 */
export async function restoreToMyGames(
  userId: string,
  gameId: string,
  row: { position: number | null; addedAt: Date },
  db: DbClient = getDb(),
): Promise<{ position: number | null; addedAt: Date; created: boolean }> {
  const now = new Date();
  const addedAt = row.addedAt.getTime() > now.getTime() ? now : row.addedAt;
  const [inserted] = await db
    .insert(userGames)
    .values({ userId, gameId, position: row.position, addedAt })
    .onConflictDoNothing()
    .returning();
  if (inserted) {
    await recordGameMilestones(userId, gameId, db);
    return { position: inserted.position, addedAt: inserted.addedAt, created: true };
  }

  const [existing] = await db
    .select()
    .from(userGames)
    .where(and(eq(userGames.userId, userId), eq(userGames.gameId, gameId)))
    .limit(1);
  if (!existing) throw new Error("user_games restore failed");
  return { position: existing.position, addedAt: existing.addedAt, created: false };
}

/**
 * The games `userId` has scores for that are not in their My Games, listed in
 * the catalog or not. The count reads only the caller's own score rows, by
 * index (`game_score_players_user_created_idx`, or the primary key), before any game
 * row is joined: its cost follows this player's history, never a game's.
 */
export async function loadPlayedBefore(
  userId: string,
  db: DbClient = getDb(),
): Promise<PlayedBeforeGame[]> {
  const played = db
    .select({
      gameId: gameScorePlayers.gameId,
      scoreCount: sql<number>`count(*)::int`.as("score_count"),
    })
    .from(gameScorePlayers)
    .where(
      and(
        eq(gameScorePlayers.userId, userId),
        notInArray(
          gameScorePlayers.gameId,
          db
            .select({ gameId: userGames.gameId })
            .from(userGames)
            .where(eq(userGames.userId, userId)),
        ),
      ),
    )
    .groupBy(gameScorePlayers.gameId)
    .as("played");
  const rows = await db
    .select({ game: gameShapeColumns, scoreCount: played.scoreCount })
    .from(played)
    .innerJoin(games, eq(games.id, played.gameId))
    .orderBy(desc(played.scoreCount), asc(games.title), asc(games.id));
  return rows.map((r) => ({ game: toGameShape(r.game), scoreCount: r.scoreCount }));
}
