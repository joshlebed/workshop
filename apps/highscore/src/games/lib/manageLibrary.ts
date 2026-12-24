// Manage library (`/games/manage`): the rules behind reordering, removing,
// sorting and narrowing My Games. Pure, so the list edits, the swipe
// thresholds and the copy are tested without a renderer.

import {
  GAME_CATEGORIES,
  type GameCategory,
  gameCategoryFor,
  gameCategoryLabel,
} from "@workshop/shared/gameRegistry";
import { type GamesResponse, type MyGame, RECENT_SCORE_DAYS } from "@workshop/shared/games";
import { neighborsForOrderedReorder } from "@workshop/ui/reorder";
import { siteOf } from "./catalogSections";
import { daysBack } from "./gameDate";
import { searchFold } from "./searchText";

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

/**
 * The list in the order `gameIds` names, by the rule `PUT /v1/games/order`
 * follows: ids that are not in the list are ignored, and games it leaves out
 * keep their order after the listed ones.
 */
export function withOrder(list: GamesResponse, gameIds: readonly string[]): GamesResponse {
  const at = new Map<string, number>();
  gameIds.forEach((id, i) => {
    if (!at.has(id)) at.set(id, i);
  });
  const rank = (g: MyGame) => at.get(g.gameId) ?? gameIds.length;
  return { ...list, games: [...list.games].sort((a, b) => rank(a) - rank(b)) };
}

/** What `POST /v1/games/:id/move` needs to put a game at `toIndex`. */
export interface LibraryMove {
  gameId: string;
  toIndex: number;
  beforeGameId: string | null;
  afterGameId: string | null;
}

/** The games either side of one, which is how the server is told where it goes. */
export type LibraryPlace = Pick<LibraryMove, "beforeGameId" | "afterGameId">;

/** Null when the game is not in the list, or is alone in it. */
export function libraryPlace(games: readonly MyGame[], gameId: string): LibraryPlace | null {
  const at = games.findIndex((g) => g.gameId === gameId);
  if (at < 0 || games.length < 2) return null;
  return {
    beforeGameId: games[at - 1]?.gameId ?? null,
    afterGameId: games[at + 1]?.gameId ?? null,
  };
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

// --- Sort and filter. Both are a view of the list for one visit: the
// player's order (`manual`, what the home shows) changes only when they save a
// sort with "Use as my order".

export type LibrarySort = "manual" | "plays" | "recent" | "added" | "name";

interface SortCopy {
  /** The row in the "Sort by" sheet. */
  title: string;
  caption: string;
  /** [as sorted, reversed]: the Sort button, and mid-sentence. */
  label: readonly [string, string];
  phrase: readonly [string, string];
}

const SORTS: Record<LibrarySort, SortCopy> = {
  manual: {
    title: "My order",
    caption: "The order home uses",
    label: ["My order", "My order"],
    phrase: ["my order", "my order"],
  },
  plays: {
    title: "Most played",
    caption: `Scores you posted in the last ${RECENT_SCORE_DAYS} days`,
    label: ["Most played", "Least played"],
    phrase: ["most played", "least played"],
  },
  recent: {
    title: "Recently played",
    caption: "When you last posted",
    label: ["Recently played", "Longest unplayed"],
    phrase: ["recently played", "longest unplayed"],
  },
  added: {
    title: "Date added",
    caption: "Newest first",
    label: ["Newest added", "Oldest added"],
    phrase: ["newest added", "oldest added"],
  },
  name: {
    title: "Name",
    caption: "A to Z",
    label: ["A to Z", "Z to A"],
    phrase: ["A to Z", "Z to A"],
  },
};

/** What the Sort button shows. */
export function sortLabel(sort: LibrarySort, reversed: boolean): string {
  return SORTS[sort].label[reversed ? 1 : 0];
}

/** The sheet's last row while a sort is on: it names the other direction. */
export function reverseSortLabel(sort: LibrarySort, reversed: boolean): string | null {
  return sort === "manual" ? null : `Reverse: ${SORTS[sort].phrase[reversed ? 0 : 1]}`;
}

export function sortedHint(sort: LibrarySort, reversed: boolean): string {
  return `Sorted by ${SORTS[sort].phrase[reversed ? 1 : 0]}. Home keeps your order.`;
}

export function orderSavedMessage(sort: LibrarySort, reversed: boolean): string {
  return `Your order now follows ${SORTS[sort].phrase[reversed ? 1 : 0]}`;
}

export function narrowedHint(shown: number, total: number): string {
  return `Showing ${shown} of ${total}. Clear the filter to reorder.`;
}

/**
 * The sheet's rows. A server from before the play counts sends none, and then
 * the two sorts that need them are not offered.
 */
export function librarySortOptions(
  games: readonly MyGame[],
): { key: LibrarySort; title: string; caption: string }[] {
  const counted = games.some((g) => g.recentScoreCount !== undefined);
  return (Object.keys(SORTS) as LibrarySort[])
    .filter((key) => counted || (key !== "plays" && key !== "recent"))
    .map((key) => ({ key, title: SORTS[key].title, caption: SORTS[key].caption }));
}

/**
 * `games` in the order a sort shows them. Ties go by name, A to Z in both
 * directions; a game never played is last in "Recently played" and first when
 * that is reversed.
 */
export function sortLibrary(
  games: readonly MyGame[],
  sort: LibrarySort,
  reversed: boolean,
): MyGame[] {
  if (sort === "manual") return [...games];
  const byName = (a: MyGame, b: MyGame) => a.game.title.localeCompare(b.game.title);
  const compare: Record<Exclude<LibrarySort, "manual">, (a: MyGame, b: MyGame) => number> = {
    plays: (a, b) => (b.recentScoreCount ?? 0) - (a.recentScoreCount ?? 0),
    recent: (a, b) => descending(a.lastPlayedOn ?? "", b.lastPlayedOn ?? ""),
    added: (a, b) => descending(a.addedAt, b.addedAt),
    name: byName,
  };
  const direction = reversed ? -1 : 1;
  return [...games].sort((a, b) => direction * compare[sort](a, b) || byName(a, b));
}

function descending(a: string, b: string): number {
  return a === b ? 0 : a < b ? 1 : -1;
}

/** Find games' chips, over your own library: "Friends play", or one game type. */
export type LibraryChipKey = GameCategory | "friends";

const CATEGORY_RANK = new Map<GameCategory, number>(GAME_CATEGORIES.map((c, i) => [c.key, i]));

/**
 * As on Find games: "Friends play" leads when it would narrow the list, then
 * each type in the library, the biggest first; a lone type gets no chip.
 */
export function libraryChips(
  games: readonly MyGame[],
  friendGameIds: ReadonlySet<string>,
): { key: LibraryChipKey; label: string }[] {
  const counts = new Map<GameCategory, number>();
  for (const g of games) {
    const category = gameCategoryFor(g.game);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const types = [...counts]
    .sort(([a, x], [b, y]) => y - x || (CATEGORY_RANK.get(a) ?? 0) - (CATEGORY_RANK.get(b) ?? 0))
    .map(([key, count]) => ({ key, label: `${gameCategoryLabel(key)} ${count}` }));
  const friends = games.filter((g) => friendGameIds.has(g.gameId)).length;
  return [
    ...(friends > 0 && friends < games.length
      ? [{ key: "friends" as const, label: `Friends play ${friends}` }]
      : []),
    ...(types.length > 1 ? types : []),
  ];
}

/** The screen's sort, search and chip. Kept for the visit only. */
export interface LibraryViewState {
  sort: LibrarySort;
  reversed: boolean;
  query: string;
  chip: LibraryChipKey | null;
}

export const LIBRARY_VIEW: LibraryViewState = {
  sort: "manual",
  reversed: false,
  query: "",
  chip: null,
};

export interface LibraryView {
  games: MyGame[];
  /** The sort and chip in effect: one the library cannot show any more is off. */
  sort: LibrarySort;
  chip: LibraryChipKey | null;
  narrowed: boolean;
  /** Dragging and moving to an end only mean something in the whole list in the player's order. */
  reorderable: boolean;
}

/** What the screen lists for a state. */
export function libraryView(
  games: readonly MyGame[],
  state: LibraryViewState,
  friendGameIds: ReadonlySet<string>,
): LibraryView {
  const sort = librarySortOptions(games).some((o) => o.key === state.sort) ? state.sort : "manual";
  const chip = libraryChips(games, friendGameIds).some((c) => c.key === state.chip)
    ? state.chip
    : null;
  const query = searchFold(state.query);
  const shown = games.filter(
    (g) =>
      (chip === null ||
        (chip === "friends" ? friendGameIds.has(g.gameId) : gameCategoryFor(g.game) === chip)) &&
      (searchFold(g.game.title).includes(query) || searchFold(siteOf(g.game.url)).includes(query)),
  );
  const narrowed = query !== "" || chip !== null;
  return {
    games: sortLibrary(shown, sort, state.reversed),
    sort,
    chip,
    narrowed,
    reorderable: sort === "manual" && !narrowed,
  };
}

/** The quiet line under a game: the number the sort goes by. */
export function libraryRowLine(
  game: MyGame,
  sort: LibrarySort,
  today: string,
  now: Date = new Date(),
): string {
  if (sort === "added" || game.recentScoreCount === undefined) {
    return addedLabel(game.addedAt, now);
  }
  if (sort === "recent") return playedLabel(game.lastPlayedOn ?? null, today);
  const n = game.recentScoreCount;
  return `${n === 0 ? "No scores" : n === 1 ? "1 score" : `${n} scores`} in ${RECENT_SCORE_DAYS} days`;
}

/** "Played today" / "Played yesterday" / "Played 3 days ago" / "Never played". */
function playedLabel(day: string | null, today: string): string {
  if (day === null) return "Never played";
  const ago = daysBack(day, today);
  if (ago === 0) return "Played today";
  return ago === 1 ? "Played yesterday" : `Played ${ago} days ago`;
}

export const LIBRARY_HINT_TOUCH = "Drag to reorder. Swipe a game for more.";
export const LIBRARY_HINT_WEB = "Drag to reorder. Tap a game for more.";

export function removedMessage(title: string): string {
  return `Removed ${title}`;
}

/** `index` is its place in the player's order, or -1 when that is not what is on screen. */
export function restoredMessage(title: string, index: number): string {
  return index >= 0 ? `${title} is back at number ${index + 1}` : `${title} is back`;
}
