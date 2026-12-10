import type { CatalogGame, DiscoveryGame, Game } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  catalogNoMatch,
  catalogRows,
  filterCatalogSections,
  friendsFeedRows,
  friendsPlayLine,
  groupCatalogRows,
  playerCountLine,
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

describe("groupCatalogRows", () => {
  it("sorts rows by weight inside a type, and types by their most-played game", () => {
    const sections = groupCatalogRows([
      row("wordle", "wordle", 1),
      row("connections", "connections", 2),
      row("globle", "globle", 5),
      row("mystery", null, 3),
    ]);
    expect(sections.map((s) => [s.title, s.data.map((r) => r.game.id)])).toEqual([
      ["Geography", ["globle"]],
      ["Other", ["mystery"]],
      ["Word games", ["connections", "wordle"]],
    ]);
  });

  it("breaks weight ties by registry category order, then title", () => {
    const sections = groupCatalogRows([
      row("b", null, 0, "Beta"),
      row("a", null, 0, "Alpha"),
      row("wordle", "wordle", 0),
      row("globle", "globle", 0),
    ]);
    expect(sections.map((s) => s.category)).toEqual(["words", "geography", "other"]);
    expect(sections[2]?.data.map((r) => r.game.title)).toEqual(["Alpha", "Beta"]);
  });

  it("drops empty categories", () => {
    expect(groupCatalogRows([])).toEqual([]);
  });

  it("puts games you can still add first in a type, owned ones after", () => {
    const [geo] = groupCatalogRows([
      row("globle", "globle", 30, "Globle", true),
      row("worldle", "worldle", 5, "Worldle"),
      row("tradle", "tradle", 9, "Tradle"),
    ]);
    expect(geo?.data.map((r) => r.game.id)).toEqual(["tradle", "worldle", "globle"]);
  });

  it("orders types by their most-played game, owned or not", () => {
    const sections = groupCatalogRows([
      row("wordle", "wordle", 10),
      row("globle", "globle", 30, "Globle", true),
    ]);
    expect(sections.map((s) => s.category)).toEqual(["geography", "words"]);
  });

  it("keeps a game added on this visit in place once the server says it is owned", () => {
    const rows = [row("worldle", "worldle", 20, "Worldle", true), row("tradle", "tradle", 9)];
    expect(groupCatalogRows(rows)[0]?.data.map((r) => r.game.id)).toEqual(["tradle", "worldle"]);
    expect(groupCatalogRows(rows, ["worldle"])[0]?.data.map((r) => r.game.id)).toEqual([
      "worldle",
      "tradle",
    ]);
  });
});

describe("filterCatalogSections", () => {
  const sections = groupCatalogRows([
    row("wordle", "wordle", 3, "Wordle"),
    row("globle", "globle", 5, "Globle"),
    row("mystery", null, 1, "Café Quiz"),
  ]);

  it("returns everything for a blank search and no type", () => {
    expect(filterCatalogSections(sections, { query: "  ", category: null })).toEqual(sections);
  });

  it("matches anywhere in the name, case and accents folded, and drops empty types", () => {
    const out = filterCatalogSections(sections, { query: "CAFE", category: null });
    expect(out.map((s) => [s.category, s.data.map((r) => r.game.id)])).toEqual([
      ["other", ["mystery"]],
    ]);
    expect(
      filterCatalogSections(sections, { query: "bl", category: null }).map((s) => s.category),
    ).toEqual(["geography"]);
  });

  it("matches the game's site", () => {
    const out = filterCatalogSections(sections, { query: "wordle.example", category: null });
    expect(out.flatMap((s) => s.data.map((r) => r.game.id))).toEqual(["wordle"]);
  });

  it("narrows to one type", () => {
    expect(
      filterCatalogSections(sections, { query: "", category: "words" }).map((s) => s.category),
    ).toEqual(["words"]);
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
