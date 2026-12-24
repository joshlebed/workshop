// Manage library (`/games/manage`): the rules behind reordering and removing
// games in My Games. Pure, so the list edits, the swipe thresholds and the
// copy are tested without a renderer.

import type { GamesResponse, MyGame } from "@workshop/shared/games";
import { neighborsForOrderedReorder } from "@workshop/ui/reorder";

/** `/games/manage`, or `?game=<id>` to open at that game's row. */
export function manageLibraryRoute(gameId?: string): string {
  return gameId ? `/games/manage?game=${encodeURIComponent(gameId)}` : "/games/manage";
}

/** Every row is this tall, so the list can scroll to a game it has not drawn. */
export const LIBRARY_ROW_HEIGHT = 68;
/** The Remove action a short swipe left leaves showing. */
export const SWIPE_REMOVE_WIDTH = 88;
/** Each of Top and Bottom, shown by a swipe right. */
export const SWIPE_MOVE_WIDTH = 76;
/** A swipe left past this share of the row removes the game on release. */
const FULL_SWIPE_FRACTION = 0.55;

/** The offset (negative: leftwards) past which a release removes the game. */
export function fullSwipeOffset(rowWidth: number): number {
  return -Math.round(Math.max(SWIPE_REMOVE_WIDTH + 44, rowWidth * FULL_SWIPE_FRACTION));
}

/** A removed game and where it sat, which is what Undo puts back. */
export interface RemovedGame {
  game: MyGame;
  index: number;
}

export function withoutGame(
  list: GamesResponse,
  gameId: string,
): { list: GamesResponse; removed: RemovedGame | null } {
  const index = list.games.findIndex((g) => g.gameId === gameId);
  const game = list.games[index];
  if (!game) return { list, removed: null };
  return {
    list: { ...list, games: list.games.filter((g) => g.gameId !== gameId) },
    removed: { game, index },
  };
}

/** The list with a removed game back where it was (or at the end of a shorter list). */
export function withGameRestored(list: GamesResponse, removed: RemovedGame): GamesResponse {
  if (list.games.some((g) => g.gameId === removed.game.gameId)) return list;
  const games = list.games.slice();
  games.splice(Math.min(removed.index, games.length), 0, removed.game);
  return { ...list, games };
}

export function withGameMoved(list: GamesResponse, gameId: string, toIndex: number): GamesResponse {
  const fromIndex = list.games.findIndex((g) => g.gameId === gameId);
  if (fromIndex < 0 || fromIndex === toIndex) return list;
  const games = list.games.slice();
  const [moved] = games.splice(fromIndex, 1);
  if (!moved) return list;
  games.splice(toIndex, 0, moved);
  return { ...list, games };
}

/** What `POST /v1/games/:id/move` needs to put a game at `toIndex`. */
export interface LibraryMove {
  gameId: string;
  toIndex: number;
  beforeGameId: string | null;
  afterGameId: string | null;
}

/** Null when the game is already there or either index is off the list. */
export function libraryMove(
  games: MyGame[],
  fromIndex: number,
  toIndex: number,
): LibraryMove | null {
  const moved = games[fromIndex];
  const neighbors = neighborsForOrderedReorder(games, fromIndex, toIndex);
  if (!moved || !neighbors) return null;
  return {
    gameId: moved.gameId,
    toIndex,
    beforeGameId: neighbors.before?.gameId ?? null,
    afterGameId: neighbors.after?.gameId ?? null,
  };
}

/** Move to top / Move to bottom. Null when the game is already at that end. */
export function libraryEdgeMove(
  games: MyGame[],
  gameId: string,
  edge: "top" | "bottom",
): LibraryMove | null {
  const fromIndex = games.findIndex((g) => g.gameId === gameId);
  return libraryMove(games, fromIndex, edge === "top" ? 0 : games.length - 1);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Added Dec 3", with the year once it is not this one. Empty for an unreadable date. */
export function addedLabel(addedAt: string, now: Date = new Date()): string {
  const added = new Date(addedAt);
  if (Number.isNaN(added.getTime())) return "";
  const day = `${MONTHS[added.getMonth()]} ${added.getDate()}`;
  return added.getFullYear() === now.getFullYear()
    ? `Added ${day}`
    : `Added ${day}, ${added.getFullYear()}`;
}

export const LIBRARY_HINT_TOUCH = "Drag to reorder. Swipe a game for more.";
export const LIBRARY_HINT_WEB = "Drag to reorder. Tap a game for more.";

export function removedMessage(title: string): string {
  return `Removed ${title}`;
}
