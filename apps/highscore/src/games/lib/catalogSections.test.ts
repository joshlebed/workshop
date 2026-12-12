import type { CatalogGame, DiscoveryGame, Game } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  addByUrlOffer,
  type CatalogRow,
  catalogNoMatch,
  catalogTypeChips,
  filterCatalogRows,
  friendsPlayLine,
  mergeCatalogRows,
  parseAddByUrlQuery,
  playerCountLine,
  sortCatalogRows,
} from "./catalogSections";

function game(id: string, gameKey: string | null, title = id, normalizedUrl?: string): Game {
  const norm = normalizedUrl ?? `${id}.example.com`;
  return {
    id,
    url: `https://${norm}`,
    normalizedUrl: norm,
    title,
    iconUrl: null,
    gameKey,
    scoreDirection: "desc",
    scoreSpec: null,
    summarySpec: null,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

const row = (
  id: string,
  key: string | null,
  counts: { friends?: number; players?: number },
  title = id,
  inMyGames = false,
  normalizedUrl?: string,
): CatalogRow => ({
  game: game(id, key, title, normalizedUrl),
  subtitle: null,
  friendCount: counts.friends ?? 0,
  playerCount: counts.players ?? 0,
  inMyGames,
});

const ids = (rows: { game: { id: string } }[]) => rows.map((r) => r.game.id);

describe("mergeCatalogRows", () => {
  it("deduplicates overlapping games, keeping friend subtitle and platform player count", () => {
    const g = game("wordle", "wordle", "Wordle", "nytimes.com/games/wordle");
    const discovery: DiscoveryGame[] = [
      {
        game: g,
        friends: [
          { userId: "u1", displayName: "Sam" },
          { userId: "u2", displayName: "Alex" },
          { userId: "u3", displayName: "Q" },
        ],
        inMyGames: false,
      },
    ];
    const catalog: CatalogGame[] = [{ game: g, playerCount: 45, inMyGames: true }];

    const merged = mergeCatalogRows(discovery, catalog);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      subtitle: "3 friends · Sam, Alex +1",
      friendCount: 3,
      playerCount: 45,
      inMyGames: true,
    });
  });

  it("keeps unlisted friend-played games alongside catalog-only games (which never show names)", () => {
    const unlisted: DiscoveryGame = {
      game: game("termo", null, "TERMO", "term.ooo"),
      friends: [{ userId: "u1", displayName: "Renata" }],
      inMyGames: false,
    };
    const catalogOnly: CatalogGame = {
      game: game("framed", "framed", "Framed", "framed.wtf"),
      playerCount: 18,
      inMyGames: false,
    };

    const merged = mergeCatalogRows([unlisted], [catalogOnly]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({
      subtitle: "1 friend · Renata",
      friendCount: 1,
      playerCount: 0,
    });
    expect(merged[1]).toMatchObject({
      subtitle: "18 players",
      friendCount: 0,
      playerCount: 18,
    });
  });
});

describe("sortCatalogRows", () => {
  it("ranks friends-played games ahead of catalog-only games regardless of platform player count", () => {
    const rows = sortCatalogRows([
      row("plain", null, { players: 50 }, "Plain"),
      row("wordle", "wordle", { friends: 1, players: 10 }, "Wordle"),
      row("globle", "globle", { friends: 5, players: 20 }, "Globle"),
      row("framed", "framed", { players: 12 }, "Framed"),
      row("mystery", null, { friends: 1, players: 30 }, "Mystery"),
    ]);
    expect(ids(rows)).toEqual(["globle", "mystery", "wordle", "plain", "framed"]);
  });

  it("breaks ties by title", () => {
    expect(
      ids(
        sortCatalogRows([
          row("b", null, { players: 0 }, "Beta"),
          row("a", null, { players: 0 }, "Alpha"),
        ]),
      ),
    ).toEqual(["a", "b"]);
  });

  it("puts addable games first and sinks owned ones (keeping friends-first inside owned)", () => {
    const rows = sortCatalogRows([
      row("globle", "globle", { friends: 8, players: 40 }, "Globle", true),
      row("framed", "framed", { players: 15 }, "Framed", true),
      row("plain", null, { players: 20 }, "Plain", false),
      row("tradle", "tradle", { friends: 2, players: 9 }, "Tradle", false),
    ]);
    expect(ids(rows)).toEqual(["tradle", "plain", "globle", "framed"]);
  });

  it("keeps a game added on this visit in place once the server says it is owned", () => {
    const rows = [
      row("worldle", "worldle", { friends: 6 }, "Worldle", true),
      row("tradle", "tradle", { friends: 2 }, "Tradle"),
    ];
    expect(ids(sortCatalogRows(rows))).toEqual(["tradle", "worldle"]);
    expect(ids(sortCatalogRows(rows, ["worldle"]))).toEqual(["worldle", "tradle"]);
  });

  it("does not change its input", () => {
    const rows = [row("a", null, { players: 1 }), row("b", null, { players: 2 })];
    sortCatalogRows(rows);
    expect(ids(rows)).toEqual(["a", "b"]);
  });
});

describe("catalogTypeChips", () => {
  it("leads with the type of the highest-ranked game (friends tier beats catalog-only)", () => {
    const chips = catalogTypeChips([
      row("wordle", "wordle", { players: 90 }),
      row("connections", "connections", { friends: 1, players: 2 }),
      row("globle", "globle", { friends: 5, players: 10 }),
      row("mystery", null, { friends: 3 }),
    ]);
    expect(chips).toEqual([
      { category: "geography", title: "Geography", count: 1 },
      { category: "other", title: "Other", count: 1 },
      { category: "words", title: "Word games", count: 2 },
    ]);
  });

  it("breaks ties by registry category order", () => {
    const chips = catalogTypeChips([
      row("a", null, { players: 0 }),
      row("wordle", "wordle", { players: 0 }),
      row("globle", "globle", { players: 0 }),
    ]);
    expect(chips.map((c) => c.category)).toEqual(["words", "geography", "other"]);
  });

  it("is empty for no rows", () => {
    expect(catalogTypeChips([])).toEqual([]);
  });
});

describe("filterCatalogRows", () => {
  const rows = sortCatalogRows([
    row("wordle", "wordle", { friends: 3 }, "Wordle", false, "nytimes.com/games/wordle"),
    row("globle", "globle", { friends: 5 }, "Globle", false, "globle-game.com"),
    row("mystery", null, { players: 1 }, "Café Quiz", false, "cafequiz.example.com"),
  ]);

  it("returns everything, in order, for a blank search and no type", () => {
    expect(filterCatalogRows(rows, { query: "  ", category: null })).toEqual(rows);
  });

  it("matches anywhere in the name, case and accents folded", () => {
    expect(ids(filterCatalogRows(rows, { query: "CAFE", category: null }))).toEqual(["mystery"]);
    expect(ids(filterCatalogRows(rows, { query: "bl", category: null }))).toEqual(["globle"]);
  });

  it("matches the game's site and URL aliases", () => {
    expect(ids(filterCatalogRows(rows, { query: "globle-game.com", category: null }))).toEqual([
      "globle",
    ]);
    // wordle.com is a GAME_URL_ALIASES entry for nytimes.com/games/wordle.
    expect(ids(filterCatalogRows(rows, { query: "wordle.com", category: null }))).toEqual([
      "wordle",
    ]);
    expect(
      ids(
        filterCatalogRows(rows, {
          query: "https://www.nytimes.com/games/wordle?ref=share",
          category: null,
        }),
      ),
    ).toEqual(["wordle"]);
  });

  it("narrows to one type, together with the search", () => {
    expect(ids(filterCatalogRows(rows, { query: "", category: "words" }))).toEqual(["wordle"]);
    expect(ids(filterCatalogRows(rows, { query: "glo", category: "words" }))).toEqual([]);
  });

  it("says what found nothing", () => {
    expect(catalogNoMatch("  zork ")).toBe("No games match “zork”");
  });
});

describe("parseAddByUrlQuery and addByUrlOffer", () => {
  const existing = [
    row("wordle", "wordle", { friends: 2 }, "Wordle", false, "nytimes.com/games/wordle"),
  ];

  it("recognizes scheme-less and full URLs and normalizes them", () => {
    expect(parseAddByUrlQuery("puzzmo.com")).toEqual({
      raw: "puzzmo.com",
      normalized: "puzzmo.com",
      display: "puzzmo.com",
    });
    expect(parseAddByUrlQuery("  https://www.catfishing.net/daily/?ref=1  ")).toEqual({
      raw: "https://www.catfishing.net/daily/?ref=1",
      normalized: "catfishing.net/daily",
      display: "catfishing.net/daily",
    });
  });

  it("ignores plain text, multi-word queries, and half-typed 1-letter TLDs", () => {
    expect(parseAddByUrlQuery("")).toBeNull();
    expect(parseAddByUrlQuery("wordle")).toBeNull();
    expect(parseAddByUrlQuery("wordle.c")).toBeNull();
    expect(parseAddByUrlQuery("daily puzzle.com")).toBeNull();
    expect(parseAddByUrlQuery("mailto:test@example.com")).toBeNull();
  });

  it("suppresses the add-by-link offer when the URL exact-matches a game already in the list", () => {
    expect(addByUrlOffer("wordle.com", existing)).toBeNull();
    expect(addByUrlOffer("https://www.nytimes.com/games/wordle", existing)).toBeNull();
  });

  it("offers add-by-link for a valid URL not in the list (including a bare host with sub-path games)", () => {
    expect(addByUrlOffer("catfishing.net", existing)).toEqual({
      raw: "catfishing.net",
      normalized: "catfishing.net",
      display: "catfishing.net",
    });
    expect(addByUrlOffer("nytimes.com", existing)).toEqual({
      raw: "nytimes.com",
      normalized: "nytimes.com",
      display: "nytimes.com",
    });
  });
});

describe("row helpers", () => {
  it("friendsPlayLine names up to two friends", () => {
    expect(friendsPlayLine([])).toBeNull();
    expect(friendsPlayLine([{ displayName: "Sam" }])).toBe("Sam plays");
    expect(friendsPlayLine([{ displayName: "Sam" }, { displayName: null }])).toBe(
      "Sam & Someone play",
    );
    expect(
      friendsPlayLine([{ displayName: "Sam" }, { displayName: "Alex" }, { displayName: "Q" }]),
    ).toBe("Sam, Alex +1 play");
  });

  it("playerCountLine pluralizes", () => {
    expect(playerCountLine(0)).toBe("No players yet");
    expect(playerCountLine(1)).toBe("1 player");
    expect(playerCountLine(12)).toBe("12 players");
  });
});
