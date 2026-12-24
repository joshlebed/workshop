// The Add-game screen's one list: every game you could add, from two reads
// merged into one row shape (`mergeCatalogRows`): what your friends play
// (`GET /v1/games/discovery?includeOwned=1`: listed or not, with names) and
// the catalog (`GET /v1/games/catalog`: listed games, a platform-wide count,
// never a name). The order is one rule (`sortCatalogRows`): games you can
// still add first; among them the ones more of your friends play, then the
// ones more people play; a game you already have sinks below, since the
// screen is for adding. It is one list, never sections by type. The chips
// above it (`catalogChips`) narrow it: "Friends play", then each game type.
// The search box (`searchCatalog`) takes a name, a site or a link; a link no
// row answers is offered as a row of its own.

import {
  GAME_CATEGORIES,
  type GameCategory,
  gameCategoryFor,
  gameCategoryLabel,
} from "@workshop/shared/gameRegistry";
import type { CatalogGame, DiscoveryGame, Game } from "@workshop/shared/games";
import { linkQuery } from "./linkQuery";
import { isListdleLink } from "./listdle";
import { searchFold } from "./searchText";

export interface CatalogRow {
  game: Game;
  /** "3 friends · Sam, Alex +1" / "12 players" / the site of a game added by link. */
  subtitle: string | null;
  /** How many of your friends play it (0 = none): the first thing rows are ordered by. */
  friends: number;
  /** How many people play it platform-wide; 0 when unknown (an unlisted game a friend plays). */
  weight: number;
  inMyGames: boolean;
}

/** A chip narrows the list to the games your friends play, or to one game type. */
export type CatalogChipKey = GameCategory | "friends";

export interface CatalogChip {
  key: CatalogChipKey;
  title: string;
  count: number;
}

const CATEGORY_RANK = new Map<GameCategory, number>(GAME_CATEGORIES.map((c, i) => [c.key, i]));

/**
 * Both reads as one set of rows, one per game. A game your friends play says
 * who ("3 friends · Sam, Alex +1"), whether or not it is listed; any other
 * game says only how many people play it. The catalog read never carries a
 * name, so a name on a row is always a friend's.
 */
export function mergeCatalogRows(
  friendGames: readonly DiscoveryGame[],
  catalog: readonly CatalogGame[],
): CatalogRow[] {
  const byId = new Map<string, CatalogRow>();
  for (const cg of catalog) {
    byId.set(cg.game.id, {
      game: cg.game,
      subtitle: playerCountLine(cg.playerCount),
      friends: 0,
      weight: cg.playerCount,
      inMyGames: cg.inMyGames,
    });
  }
  for (const dg of friendGames) {
    const n = dg.friends.length;
    const names = friendNamesLine(dg.friends);
    const listed = byId.get(dg.game.id);
    byId.set(dg.game.id, {
      game: dg.game,
      subtitle: names
        ? `${n} ${n === 1 ? "friend" : "friends"} · ${names}`
        : (listed?.subtitle ?? null),
      friends: n,
      weight: listed?.weight ?? 0,
      inMyGames: dg.inMyGames || (listed?.inMyGames ?? false),
    });
  }
  return [...byId.values()];
}

/**
 * Games added by link on this visit join the rows (a new game is in neither
 * read), so the row that was tapped stays on screen as "Added".
 */
export function withLinkGames(rows: readonly CatalogRow[], games: readonly Game[]): CatalogRow[] {
  const have = new Set(rows.map((r) => r.game.id));
  const extra: CatalogRow[] = [];
  for (const game of games) {
    if (have.has(game.id)) continue;
    have.add(game.id);
    extra.push({ game, subtitle: siteOf(game.url), friends: 0, weight: 0, inMyGames: true });
  }
  return [...rows, ...extra];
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
    (a, b) =>
      Number(sinks(a)) - Number(sinks(b)) ||
      b.friends - a.friends ||
      b.weight - a.weight ||
      a.game.title.localeCompare(b.game.title),
  );
}

/**
 * The chips for these rows. "Friends play" leads when some, but not all, of
 * the rows are games a friend plays. Then every type with a game, the type
 * of the best-placed game first (so the chips lead with what the list leads
 * with), ties in the registry's category order; a lone type gets no chip.
 */
export function catalogChips(rows: readonly CatalogRow[]): CatalogChip[] {
  const byCategory = new Map<GameCategory, { count: number; friends: number; top: number }>();
  let friendRows = 0;
  for (const row of rows) {
    if (row.friends > 0) friendRows += 1;
    const category = gameCategoryFor(row.game);
    const entry = byCategory.get(category) ?? { count: 0, friends: 0, top: 0 };
    entry.count += 1;
    if (row.friends > entry.friends || (row.friends === entry.friends && row.weight > entry.top)) {
      entry.friends = row.friends;
      entry.top = row.weight;
    }
    byCategory.set(category, entry);
  }
  const types: CatalogChip[] = [...byCategory]
    .sort(
      ([a, x], [b, y]) =>
        y.friends - x.friends ||
        y.top - x.top ||
        (CATEGORY_RANK.get(a) ?? 0) - (CATEGORY_RANK.get(b) ?? 0),
    )
    .map(([category, { count }]) => ({
      key: category,
      title: gameCategoryLabel(category),
      count,
    }));
  const friends: CatalogChip[] =
    friendRows > 0 && friendRows < rows.length
      ? [{ key: "friends", title: "Friends play", count: friendRows }]
      : [];
  return [...friends, ...(types.length > 1 ? types : [])];
}

/** The rows a chip leaves (`null` = all of them), keeping their order. */
export function filterCatalogRows(
  rows: readonly CatalogRow[],
  chip: CatalogChipKey | null,
): CatalogRow[] {
  if (chip === null) return [...rows];
  return rows.filter((r) =>
    chip === "friends" ? r.friends > 0 : gameCategoryFor(r.game) === chip,
  );
}

/** A link in the search box that no row answers: offered as a row of its own. */
export interface CatalogLinkOffer {
  /** The site, as the row's name: "playplain.app". */
  host: string;
  /** The page below the site, when present. */
  path: string | null;
  /** What to send to the server. */
  url: string;
  /** `linkQuery`'s key, to remember which game the link became. */
  key: string;
  /**
   * Above the matches for a link to a page, or when nothing else matches;
   * below them for a bare site that also finds games, which is more likely a
   * search by site ("nytimes.com") than a game's address.
   */
  position: "first" | "last";
}

export interface CatalogSearch {
  rows: CatalogRow[];
  link: CatalogLinkOffer | null;
}

/**
 * The one search. A name or site narrows the rows (anywhere in the game's
 * name or its site, case and accents folded), keeping their order, so a
 * friend's game still comes before everyone's. A link finds the game at that
 * address first (`linkGameIds`: links added on this visit and the game each
 * became), then the other games on its site; when no game is at that address
 * the link itself is offered. A Listdle page is about a game but is not one, so
 * it answers with nothing and the screen says why.
 */
export function searchCatalog(
  rows: readonly CatalogRow[],
  query: string,
  linkGameIds: Readonly<Record<string, string>> = {},
): CatalogSearch {
  const q = searchFold(query);
  if (!q) return { rows: [...rows], link: null };
  if (isListdleLink(query)) return { rows: [], link: null };
  const link = linkQuery(query);
  if (!link) {
    return {
      rows: rows.filter(
        (r) => searchFold(r.game.title).includes(q) || searchFold(siteOf(r.game.url)).includes(q),
      ),
      link: null,
    };
  }
  const known = rows.find(
    (r) => r.game.normalizedUrl === link.key || r.game.id === linkGameIds[link.key],
  );
  // `includes`, not equals: "nytimes.co" on the way to "nytimes.com" keeps its matches.
  const sameSite = rows.filter(
    (r) => r !== known && siteOf(r.game.url).toLowerCase().includes(link.host),
  );
  if (known) return { rows: [known, ...sameSite], link: null };
  return {
    rows: sameSite,
    link: {
      host: link.host,
      path: link.path,
      url: link.url,
      key: link.key,
      position: link.path || sameSite.length === 0 ? "first" : "last",
    },
  };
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
function friendNamesLine(friends: { displayName: string | null }[]): string | null {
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
