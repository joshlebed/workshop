// Games played before: the ones the player has scores for and does not have in
// My Games (`playedBefore` on `GET /v1/games/catalog`). Find games shows them
// under a chip, and Manage library ends with a line that opens it. Pure, so
// the parsing, the count and the copy are tested without a renderer.

import type { Game, PlayedBeforeGame } from "@workshop/shared/games";
import { z } from "zod";

/** `/games/add` with the Played before chip selected. */
export const PLAYED_BEFORE_ROUTE = "/games/add?chip=past";

// The fields a row reads, checked; the rest of the game passes through.
const rowGame = z.object({
  id: z.string(),
  url: z.string(),
  normalizedUrl: z.string(),
  title: z.string(),
  gameKey: z.string().nullable(),
});
const playedBeforeSchema = z.array(
  z.object({
    game: z.custom<Game>((value) => rowGame.safeParse(value).success),
    scoreCount: z.number().int().positive(),
  }),
);

/** Undefined from a server without the field, or for one it can't read: unknown, not none. */
export function parsePlayedBefore(raw: unknown): PlayedBeforeGame[] | undefined {
  const parsed = playedBeforeSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/**
 * How many past games Manage library's last line counts. My Games is edited
 * before the server answers, so a game already back in it is left out here.
 */
export function pastGamesCount(
  playedBefore: readonly PlayedBeforeGame[] | undefined,
  libraryIds: ReadonlySet<string>,
): number {
  return playedBefore?.filter((p) => !libraryIds.has(p.game.id)).length ?? 0;
}

/** "3 games you played before" */
export function pastGamesLine(count: number): string {
  return `${count} ${count === 1 ? "game" : "games"} you played before`;
}

/** A past game's line in the list: "Your 14 scores come back". */
export function pastScoresLine(scoreCount: number): string {
  return scoreCount === 1 ? "Your 1 score comes back" : `Your ${scoreCount} scores come back`;
}
