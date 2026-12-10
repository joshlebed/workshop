// Grouping + ordering for the Add-game screen's two views ("Friends play" /
// "All games"). Both reduce to one row shape (`CatalogRow`) carrying a
// `weight`: how many of *your friends* play the game (friends) or how many
// people on the platform do (the catalog). Within a game type, games you can
// still add come first, then by weight (most played first); a game you already
// have sinks below them, since the screen is for adding. The game types
// themselves sort by their most-played game, so the section with the game most
// of your friends play leads. Ties fall back to the registry's category order,
// then title. Empty categories are dropped. A search and a type filter narrow
// the sections (`filterCatalogSections`).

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

export interface CatalogSection {
  category: GameCategory;
  title: string;
  data: CatalogRow[];
}

const CATEGORY_RANK = new Map<GameCategory, number>(GAME_CATEGORIES.map((c, i) => [c.key, i]));

function byWeightThenTitle(a: CatalogRow, b: CatalogRow): number {
  return b.weight - a.weight || a.game.title.localeCompare(b.game.title);
}

/**
 * `keepInPlace`: games added on this visit. The server soon reports them as
 * in My Games, but they keep their place among the addable ones so the row
 * someone just tapped doesn't jump away under their finger.
 */
export function groupCatalogRows(
  rows: CatalogRow[],
  keepInPlace: readonly string[] = [],
): CatalogSection[] {
  const sinks = (row: CatalogRow) => row.inMyGames && !keepInPlace.includes(row.game.id);
  const byCategory = new Map<GameCategory, CatalogRow[]>();
  for (const row of rows) {
    const category = gameCategoryFor(row.game);
    const list = byCategory.get(category) ?? [];
    list.push(row);
    byCategory.set(category, list);
  }
  const sections: { section: CatalogSection; top: number }[] = [];
  for (const [category, data] of byCategory) {
    const top = Math.max(...data.map((r) => r.weight));
    data.sort((a, b) => Number(sinks(a)) - Number(sinks(b)) || byWeightThenTitle(a, b));
    sections.push({ section: { category, title: gameCategoryLabel(category), data }, top });
  }
  return sections
    .sort(
      (a, b) =>
        b.top - a.top ||
        (CATEGORY_RANK.get(a.section.category) ?? 0) - (CATEGORY_RANK.get(b.section.category) ?? 0),
    )
    .map((s) => s.section);
}

/**
 * The sections narrowed by the search box (anywhere in the game's name or
 * its site, case and accents folded) and the type filter (`null` = every
 * type). Sections left empty are dropped.
 */
export function filterCatalogSections(
  sections: CatalogSection[],
  filter: { query: string; category: GameCategory | null },
): CatalogSection[] {
  const q = searchFold(filter.query);
  return sections
    .filter((s) => filter.category === null || s.category === filter.category)
    .map((s) =>
      q
        ? {
            ...s,
            data: s.data.filter(
              (r) =>
                searchFold(r.game.title).includes(q) || searchFold(siteOf(r.game.url)).includes(q),
            ),
          }
        : s,
    )
    .filter((s) => s.data.length > 0);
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
