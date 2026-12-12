// Ordering, merging, filtering, type chips and URL-offer rules for the
// Add-game screen's single unified catalog.
//
// Friends' games (`GET /v1/games/discovery?includeOwned=1`, including unlisted
// games) and the official catalog (`GET /v1/games/catalog`, platform-wide
// player count only, never names) merge client-side into one list (`CatalogRow`):
//   1. Games you can still add come before games you already own (a game added
//      on this visit keeps its place via `keepInPlace`).
//   2. Within each half, games your friends play come first (by friend count,
//      then platform player count, then title), followed by everyone else's
//      catalog games (by player count, then title).
//
// One flat list, never split by type headers; type chips (`catalogTypeChips`)
// count and filter the merged results. Typing or pasting a URL in the single
// search box resolves against existing games (including `GAME_URL_ALIASES`) or
// surfaces an inline add-by-link offer (`addByUrlOffer`) when no exact row
// exists yet.

import {
  GAME_CATEGORIES,
  type GameCategory,
  gameCategoryFor,
  gameCategoryLabel,
} from "@workshop/shared/gameRegistry";
import { type CatalogGame, type DiscoveryGame, normalizeGameUrl } from "@workshop/shared/games";
import { searchFold } from "./searchText";

export interface CatalogRow {
  game: CatalogGame["game"];
  /** "3 friends · Sam, Alex +1" when friends play it, else "12 players" (never a name). */
  subtitle: string | null;
  /** Number of the viewer's friends playing this game (0 for catalog-only rows). */
  friendCount: number;
  /** Platform-wide player count (0 when only known from friends' unlisted discovery). */
  playerCount: number;
  inMyGames: boolean;
}

/** One chip above the list: a game type, its name and how many games it has here. */
export interface CatalogTypeChip {
  category: GameCategory;
  title: string;
  count: number;
}

/** A valid game URL typed or pasted into the omnibox that is not yet in the list. */
export interface AddByUrlOffer {
  /** Exact trimmed text to send to `POST /v1/games`. */
  raw: string;
  /** Canonical key from `normalizeGameUrl` (aliases applied). */
  normalized: string;
  /** Clean host/path shown in the inline action row. */
  display: string;
}

const CATEGORY_RANK = new Map<GameCategory, number>(GAME_CATEGORIES.map((c, i) => [c.key, i]));

// Require a plausible ≥2-letter TLD so a half-typed "wordle.c" doesn't flash
// the add-by-link row before the user finishes typing.
const PLAUSIBLE_TLD = /\.[a-z]{2,}$/i;

/**
 * Popularity tier comparator (ignoring title):
 * friends-played games first (more friends, then more players), then
 * catalog-only games (more players).
 */
function comparePopularity(a: CatalogRow, b: CatalogRow): number {
  const aFriend = a.friendCount > 0 ? 1 : 0;
  const bFriend = b.friendCount > 0 ? 1 : 0;
  return bFriend - aFriend || b.friendCount - a.friendCount || b.playerCount - a.playerCount;
}

/** Priority comparator within the same ownership bucket: popularity, then title. */
function compareCatalogPriority(a: CatalogRow, b: CatalogRow): number {
  return comparePopularity(a, b) || a.game.title.localeCompare(b.game.title);
}

/**
 * Merge friends' discovery games (listed or unlisted) with the official catalog
 * into one deduplicated row set. Friend-played games show who plays them;
 * catalog-only games show only a platform-wide player count, never a name.
 */
export function mergeCatalogRows(
  discovery: readonly DiscoveryGame[],
  catalog: readonly CatalogGame[],
): CatalogRow[] {
  const catalogById = new Map<string, CatalogGame>();
  for (const cg of catalog) {
    catalogById.set(cg.game.id, cg);
  }

  const seen = new Set<string>();
  const merged: CatalogRow[] = [];

  for (const dg of discovery) {
    seen.add(dg.game.id);
    const cg = catalogById.get(dg.game.id);
    const n = dg.friends.length;
    const names = friendNamesLine(dg.friends);
    merged.push({
      game: dg.game,
      subtitle:
        names !== null
          ? `${n} ${n === 1 ? "friend" : "friends"} · ${names}`
          : cg
            ? playerCountLine(cg.playerCount)
            : null,
      friendCount: n,
      playerCount: cg?.playerCount ?? 0,
      inMyGames: dg.inMyGames || Boolean(cg?.inMyGames),
    });
  }

  for (const cg of catalog) {
    if (seen.has(cg.game.id)) continue;
    merged.push({
      game: cg.game,
      subtitle: playerCountLine(cg.playerCount),
      friendCount: 0,
      playerCount: cg.playerCount,
      inMyGames: cg.inMyGames,
    });
  }

  return merged;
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
): CatalogRow[] {
  const sinks = (row: CatalogRow) => row.inMyGames && !keepInPlace.includes(row.game.id);
  return [...rows].sort(
    (a, b) => Number(sinks(a)) - Number(sinks(b)) || compareCatalogPriority(a, b),
  );
}

/**
 * The type chips for these rows: every type with a game, ordered by the
 * highest-ranked game in that type (so the chip row leads with what the list
 * leads with — friends' top type first, then the catalog's), ties in the
 * registry's category order.
 */
export function catalogTypeChips(rows: readonly CatalogRow[]): CatalogTypeChip[] {
  const byCategory = new Map<GameCategory, { count: number; top: CatalogRow }>();
  for (const row of rows) {
    const category = gameCategoryFor(row.game);
    const entry = byCategory.get(category);
    if (!entry) {
      byCategory.set(category, { count: 1, top: row });
    } else {
      entry.count += 1;
      if (comparePopularity(row, entry.top) < 0) entry.top = row;
    }
  }
  return [...byCategory]
    .sort(
      ([a, x], [b, y]) =>
        comparePopularity(x.top, y.top) ||
        (CATEGORY_RANK.get(a) ?? 0) - (CATEGORY_RANK.get(b) ?? 0),
    )
    .map(([category, { count }]) => ({ category, title: gameCategoryLabel(category), count }));
}

/**
 * Detect whether a typed/pasted omnibox string is a usable game URL (e.g.
 * `puzzmo.com` or `https://catfishing.net/daily`). Rejects multi-word queries
 * and half-typed TLDs (`wordle.c`).
 */
export function parseAddByUrlQuery(query: string): AddByUrlOffer | null {
  const raw = query.trim();
  if (!raw || /\s/.test(raw)) return null;
  const normalized = normalizeGameUrl(raw);
  if (!normalized) return null;
  const hostPart = normalized.split(/[/:]/, 1)[0] ?? "";
  if (!PLAUSIBLE_TLD.test(hostPart)) return null;
  return { raw, normalized, display: normalized };
}

/**
 * Offer an inline "Add from link" row when the omnibox holds a valid game URL
 * that doesn't already exact-match a row in the merged catalog.
 */
export function addByUrlOffer(query: string, allRows: readonly CatalogRow[]): AddByUrlOffer | null {
  const parsed = parseAddByUrlQuery(query);
  if (!parsed) return null;
  if (allRows.some((r) => r.game.normalizedUrl === parsed.normalized)) return null;
  return parsed;
}

/**
 * The rows narrowed by the omnibox (name, site, normalized URL, or aliased URL
 * match via `normalizeGameUrl`) and a type chip (`null` = every type), keeping
 * their ranked order.
 */
export function filterCatalogRows(
  rows: readonly CatalogRow[],
  filter: { query: string; category: GameCategory | null },
): CatalogRow[] {
  const q = searchFold(filter.query);
  const urlQuery = parseAddByUrlQuery(filter.query);
  return rows.filter((r) => {
    if (filter.category !== null && gameCategoryFor(r.game) !== filter.category) return false;
    if (!q) return true;
    return (
      searchFold(r.game.title).includes(q) ||
      searchFold(siteOf(r.game.url)).includes(q) ||
      searchFold(r.game.normalizedUrl).includes(q) ||
      (urlQuery !== null && r.game.normalizedUrl === urlQuery.normalized)
    );
  });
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
