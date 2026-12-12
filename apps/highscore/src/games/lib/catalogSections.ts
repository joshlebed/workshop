// Ordering, filtering and the type chips for the Add-game screen's two views
// ("Friends play" / "All games"). Both reduce to one row shape (`CatalogRow`)
// carrying a `weight`: how many of *your friends* play the game (friends) or
// how many people on the platform do (the catalog). The screen shows one list,
// never sections by type: games you can still add come first, most played
// first, so the top of the list is a mix of types; a game you already have
// sinks below them, since the screen is for adding. Ties fall back to the
// title. The type chips above the list (`catalogTypeChips`) count each type
// and narrow the list to one (`filterCatalogRows`), together with the search.

import {
  GAME_CATEGORIES,
  type GameCategory,
  gameCategoryFor,
  gameCategoryLabel,
} from "@workshop/shared/gameRegistry";
import type { CatalogGame, DiscoveryGame } from "@workshop/shared/games";
import { searchFold } from "./searchText";

export interface CatalogRow {
  game: CatalogGame["game"];
  /** "3 friends · Sam, Alex +1" / "12 players" — built by the row builders below. */
  subtitle: string | null;
  /** Popularity in the tab's population: friend count or platform player count. */
  weight: number;
  inMyGames: boolean;
}

/** One chip above the list: a game type, its name and how many games it has here. */
export interface CatalogTypeChip {
  category: GameCategory;
  title: string;
  count: number;
}

const CATEGORY_RANK = new Map<GameCategory, number>(GAME_CATEGORIES.map((c, i) => [c.key, i]));

/**
 * The list, in order. `keepInPlace`: games added on this visit. The server
 * soon reports them as in My Games, but they keep their place among the
 * addable ones so the row someone just tapped doesn't jump away under their
 * finger.
 */
export function sortCatalogRows(
  rows: readonly CatalogRow[],
  keepInPlace: readonly string[] = [],
): CatalogRow[] {
  const sinks = (row: CatalogRow) => row.inMyGames && !keepInPlace.includes(row.game.id);
  return [...rows].sort(
    (a, b) =>
      Number(sinks(a)) - Number(sinks(b)) ||
      b.weight - a.weight ||
      a.game.title.localeCompare(b.game.title),
  );
}

/**
 * The type chips for these rows: every type with a game, the type of the most
 * played game first (so the chip row leads with what the list leads with),
 * ties in the registry's category order.
 */
export function catalogTypeChips(rows: readonly CatalogRow[]): CatalogTypeChip[] {
  const byCategory = new Map<GameCategory, { count: number; top: number }>();
  for (const row of rows) {
    const category = gameCategoryFor(row.game);
    const entry = byCategory.get(category) ?? { count: 0, top: 0 };
    entry.count += 1;
    entry.top = Math.max(entry.top, row.weight);
    byCategory.set(category, entry);
  }
  return [...byCategory]
    .sort(
      ([a, x], [b, y]) =>
        y.top - x.top || (CATEGORY_RANK.get(a) ?? 0) - (CATEGORY_RANK.get(b) ?? 0),
    )
    .map(([category, { count }]) => ({ category, title: gameCategoryLabel(category), count }));
}

/**
 * The rows narrowed by the search box (anywhere in the game's name or its
 * site, case and accents folded) and a type chip (`null` = every type),
 * keeping their order.
 */
export function filterCatalogRows(
  rows: readonly CatalogRow[],
  filter: { query: string; category: GameCategory | null },
): CatalogRow[] {
  const q = searchFold(filter.query);
  return rows.filter(
    (r) =>
      (filter.category === null || gameCategoryFor(r.game) === filter.category) &&
      (!q || searchFold(r.game.title).includes(q) || searchFold(siteOf(r.game.url)).includes(q)),
  );
}

/** "nytimes.com" from "https://www.nytimes.com/games/wordle"; the raw text when it isn't a URL. */
function siteOf(url: string): string {
  const m = /^[a-z]+:\/\/(?:www\.)?([^/?#]+)/i.exec(url);
  return m?.[1] ?? url;
}

/** The line in place of the list when a search finds nothing. */
export function catalogNoMatch(query: string): string {
  return `No games match “${query.trim()}”`;
}

/** "Sam" / "Sam & Alex" / "Sam, Alex +2"; null for nobody. */
export function friendNamesLine(friends: { displayName: string | null }[]): string | null {
  const names = friends.map((f) => f.displayName?.trim() || "Someone");
  if (names.length === 0) return null;
  if (names.length === 1) return names[0] ?? null;
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names[0]}, ${names[1]} +${names.length - 2}`;
}

/** "Sam plays" / "Sam & Alex play" / "Sam, Alex +2 play"; null for nobody. */
export function friendsPlayLine(friends: { displayName: string | null }[]): string | null {
  const names = friendNamesLine(friends);
  if (names === null) return null;
  return `${names} ${friends.length === 1 ? "plays" : "play"}`;
}

/** "12 players" / "1 player" / "No players yet". */
export function playerCountLine(count: number): string {
  if (count === 0) return "No players yet";
  return count === 1 ? "1 player" : `${count} players`;
}

/** Friends-only rows: "3 friends · Sam, Alex +1". */
export function friendsFeedRows(games: DiscoveryGame[]): CatalogRow[] {
  return games.map((dg) => {
    const n = dg.friends.length;
    const names = friendNamesLine(dg.friends);
    return {
      game: dg.game,
      subtitle: names ? `${n} ${n === 1 ? "friend" : "friends"} · ${names}` : null,
      weight: n,
      inMyGames: dg.inMyGames,
    };
  });
}

/** Catalog rows: a count only, never a name. */
export function catalogRows(games: CatalogGame[]): CatalogRow[] {
  return games.map((cg) => ({
    game: cg.game,
    subtitle: playerCountLine(cg.playerCount),
    weight: cg.playerCount,
    inMyGames: cg.inMyGames,
  }));
}
