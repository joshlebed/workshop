// Add game merges two populations. A friend's vote and a platform vote
// never compete on raw count. Discovery alone may supply friend names.

import {
  GAME_CATEGORIES,
  type GameCategory,
  gameCategoryFor,
  gameCategoryLabel,
  identifyGameByUrl,
} from "@workshop/shared/gameRegistry";
import { type CatalogGame, type DiscoveryGame, normalizeGameUrl } from "@workshop/shared/games";
import { searchFold } from "./searchText";

export interface CatalogRow {
  game: CatalogGame["game"];
  /** "3 friends · Sam, Alex +1" / "12 players" — built by the row builders below. */
  subtitle: string | null;
  source: "friends" | "catalog";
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

function byFriends(a: CatalogRow, b: CatalogRow) {
  return Number(b.source === "friends") - Number(a.source === "friends");
}

export function mergeGames(discovery: DiscoveryGame[], catalog: CatalogGame[]): CatalogRow[] {
  const rows = new Map(catalogRows(catalog).map((row) => [row.game.id, row]));
  for (const row of friendsFeedRows(discovery)) {
    const existing = rows.get(row.game.id);
    rows.set(row.game.id, { ...row, inMyGames: row.inMyGames || !!existing?.inMyGames });
  }
  return [...rows.values()];
}

/**
 * The list, in order. `keepInPlace`: games added on this visit. The server
 * soon reports them as in My Games, but they keep their place among the
 * addable ones so the row someone just tapped doesn't jump away under their
 * finger.
 */
export function sortCatalogRows(
  rows: readonly CatalogRow[],
  keepInPlace: readonly string[] = [],
  searching = false,
): CatalogRow[] {
  const sinks = (row: CatalogRow) => row.inMyGames && !keepInPlace.includes(row.game.id);
  return [...rows].sort((a, b) => {
    const ownership = Number(sinks(a)) - Number(sinks(b));
    const source = byFriends(a, b);
    // Browse prioritizes games you can add. A search always leads with friends.
    const group = searching ? source || ownership : ownership || source;
    return group || b.weight - a.weight || a.game.title.localeCompare(b.game.title);
  });
}

/**
 * The type chips for these rows: every type with a game, the type of the most
 * played game first (so the chip row leads with what the list leads with),
 * ties in the registry's category order.
 */
export function catalogTypeChips(rows: readonly CatalogRow[]): CatalogTypeChip[] {
  const byCategory = new Map<GameCategory, { count: number; top: CatalogRow }>();
  for (const row of rows) {
    const category = gameCategoryFor(row.game);
    const entry = byCategory.get(category) ?? { count: 0, top: row };
    entry.count += 1;
    if ((byFriends(row, entry.top) || entry.top.weight - row.weight) < 0) entry.top = row;
    byCategory.set(category, entry);
  }
  return [...byCategory]
    .sort(
      ([a, x], [b, y]) =>
        byFriends(x.top, y.top) ||
        y.top.weight - x.top.weight ||
        (CATEGORY_RANK.get(a) ?? 0) - (CATEGORY_RANK.get(b) ?? 0),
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
      source: "friends",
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
    source: "catalog",
    game: cg.game,
    subtitle: playerCountLine(cg.playerCount),
    weight: cg.playerCount,
    inMyGames: cg.inMyGames,
  }));
}

export type BrowseFilter = GameCategory | "friends" | null;

// A query temporarily suspends browse filters. Clearing restores the last chip.
// Resolve exact links locally in the same order as the server. A bare host
// can cover several boards, so keep site matches alongside an unfamiliar link.
export function gameResults(rows: CatalogRow[], input: string, filter: BrowseFilter) {
  const query = input.trim();
  if (!query) {
    return {
      rows:
        filter === "friends"
          ? rows.filter((r) => r.source === "friends")
          : filterCatalogRows(rows, { query, category: filter }),
      link: null,
    };
  }
  const key =
    /\s/.test(query) || /^[^/?#]*@/.test(query.replace(/^https?:\/\//i, ""))
      ? null
      : normalizeGameUrl(query);
  if (key) {
    const exact = rows.find((r) => r.game.normalizedUrl === key);
    const definition = identifyGameByUrl(query, { catalogOnly: true });
    const canonical = definition && normalizeGameUrl(definition.canonicalUrl);
    const match = exact ?? rows.find((r) => r.game.normalizedUrl === canonical);
    if (match) return { rows: [match], link: null };
    const host = key.split("/")[0];
    const related = rows.filter(
      (r) =>
        r.game.normalizedUrl.split("/")[0] === host ||
        searchFold(r.game.title).includes(searchFold(query)) ||
        siteOf(r.game.url).toLowerCase().includes(query.toLowerCase()),
    );
    return { rows: related, link: { url: query, destination: key } };
  }
  return { rows: filterCatalogRows(rows, { query, category: null }), link: null };
}
