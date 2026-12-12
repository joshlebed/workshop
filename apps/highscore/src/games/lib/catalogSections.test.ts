import type { CatalogGame, DiscoveryGame, Game } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  catalogNoMatch,
  catalogRows,
  catalogTypeChips,
  filterCatalogRows,
  friendsFeedRows,
  friendsPlayLine,
  playerCountLine,
  sortCatalogRows,
} from "./catalogSections";

function game(id: string, gameKey: string | null, title = id): Game {
  return {
    id,
    url: `https://${id}.example.com`,
    normalizedUrl: `${id}.example.com`,
    title,
    iconUrl: null,
    gameKey,
    scoreDirection: "desc",
    scoreSpec: null,
    summarySpec: null,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

const row = (id: string, key: string | null, weight: number, title = id, inMyGames = false) => ({
  game: game(id, key, title),
  subtitle: null,
  weight,
  inMyGames,
});

const ids = (rows: { game: { id: string } }[]) => rows.map((r) => r.game.id);

describe("sortCatalogRows", () => {
  it("is one list, most played first, types mixed", () => {
    const rows = sortCatalogRows([
      row("wordle", "wordle", 1),
      row("connections", "connections", 2),
      row("globle", "globle", 5),
      row("mystery", null, 3),
    ]);
    expect(ids(rows)).toEqual(["globle", "mystery", "connections", "wordle"]);
  });

  it("breaks weight ties by title", () => {
    expect(ids(sortCatalogRows([row("b", null, 0, "Beta"), row("a", null, 0, "Alpha")]))).toEqual([
      "a",
      "b",
    ]);
  });

  it("puts games you can still add first, owned ones after", () => {
    const rows = sortCatalogRows([
      row("globle", "globle", 30, "Globle", true),
      row("wordle", "wordle", 5, "Wordle"),
      row("tradle", "tradle", 9, "Tradle"),
    ]);
    expect(ids(rows)).toEqual(["tradle", "wordle", "globle"]);
  });

  it("keeps a game added on this visit in place once the server says it is owned", () => {
    const rows = [row("worldle", "worldle", 20, "Worldle", true), row("tradle", "tradle", 9)];
    expect(ids(sortCatalogRows(rows))).toEqual(["tradle", "worldle"]);
    expect(ids(sortCatalogRows(rows, ["worldle"]))).toEqual(["worldle", "tradle"]);
  });

  it("does not change its input", () => {
    const rows = [row("a", null, 1), row("b", null, 2)];
    sortCatalogRows(rows);
    expect(ids(rows)).toEqual(["a", "b"]);
  });
});

describe("catalogTypeChips", () => {
  it("counts each type and leads with the type of the most played game", () => {
    const chips = catalogTypeChips([
      row("wordle", "wordle", 1),
      row("connections", "connections", 2),
      row("globle", "globle", 5),
      row("mystery", null, 3),
    ]);
    expect(chips).toEqual([
      { category: "geography", title: "Geography", count: 1 },
      { category: "other", title: "Other", count: 1 },
      { category: "words", title: "Word games", count: 2 },
    ]);
  });

  it("breaks ties by registry category order", () => {
    const chips = catalogTypeChips([
      row("a", null, 0),
      row("wordle", "wordle", 0),
      row("globle", "globle", 0),
    ]);
    expect(chips.map((c) => c.category)).toEqual(["words", "geography", "other"]);
  });

  it("is empty for no rows", () => {
    expect(catalogTypeChips([])).toEqual([]);
  });
});

describe("filterCatalogRows", () => {
  const rows = sortCatalogRows([
    row("wordle", "wordle", 3, "Wordle"),
    row("globle", "globle", 5, "Globle"),
    row("mystery", null, 1, "Café Quiz"),
  ]);

  it("returns everything, in order, for a blank search and no type", () => {
    expect(filterCatalogRows(rows, { query: "  ", category: null })).toEqual(rows);
  });

  it("matches anywhere in the name, case and accents folded", () => {
    expect(ids(filterCatalogRows(rows, { query: "CAFE", category: null }))).toEqual(["mystery"]);
    expect(ids(filterCatalogRows(rows, { query: "bl", category: null }))).toEqual(["globle"]);
  });

  it("matches the game's site", () => {
    expect(ids(filterCatalogRows(rows, { query: "wordle.example", category: null }))).toEqual([
      "wordle",
    ]);
  });

  it("narrows to one type, together with the search", () => {
    expect(ids(filterCatalogRows(rows, { query: "", category: "words" }))).toEqual(["wordle"]);
    expect(ids(filterCatalogRows(rows, { query: "glo", category: "words" }))).toEqual([]);
  });

  it("says what found nothing", () => {
    expect(catalogNoMatch("  zork ")).toBe("No games match “zork”");
  });
});

describe("row builders", () => {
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

  it("friends rows say how many and which friends; catalog rows say only how many", () => {
    const dg: DiscoveryGame = {
      game: game("d", "wordle"),
      friends: [
        { userId: "u1", displayName: "Sam" },
        { userId: "u2", displayName: "Alex" },
        { userId: "u3", displayName: "Q" },
      ],
      inMyGames: true,
    };
    expect(friendsFeedRows([dg])[0]).toMatchObject({
      subtitle: "3 friends · Sam, Alex +1",
      weight: 3,
      inMyGames: true,
    });
    const cg: CatalogGame = { game: game("c", null), playerCount: 3, inMyGames: false };
    expect(catalogRows([cg])[0]).toMatchObject({ subtitle: "3 players", weight: 3 });
  });
});
