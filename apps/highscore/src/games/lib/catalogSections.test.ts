import type { CatalogGame, DiscoveryGame, Game } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  catalogChips,
  catalogNoMatch,
  filterCatalogRows,
  friendsPlayLine,
  mergeCatalogRows,
  playerCountLine,
  searchCatalog,
  sortCatalogRows,
  withLinkGames,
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
  friends: 0,
  weight,
  inMyGames,
});

/** A row `friends` of your friends play. */
const friendRow = (id: string, key: string | null, friends: number, weight = 0, title = id) => ({
  ...row(id, key, weight, title),
  friends,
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

  it("puts what your friends added first, then what everyone added", () => {
    const rows = sortCatalogRows([
      row("globle", "globle", 500),
      friendRow("unlisted", null, 1, 0),
      friendRow("wordle", "wordle", 3, 40),
      friendRow("tradle", "tradle", 3, 90),
      row("connections", "connections", 20),
    ]);
    expect(ids(rows)).toEqual(["tradle", "wordle", "unlisted", "globle", "connections"]);
  });

  it("still sinks a game you have below every game you can add", () => {
    const rows = sortCatalogRows([
      { ...friendRow("wordle", "wordle", 9), inMyGames: true },
      row("globle", "globle", 1),
    ]);
    expect(ids(rows)).toEqual(["globle", "wordle"]);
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

describe("catalogChips", () => {
  it("counts each type and leads with the type of the most played game", () => {
    const chips = catalogChips([
      row("wordle", "wordle", 1),
      row("connections", "connections", 2),
      row("globle", "globle", 5),
      row("mystery", null, 3),
    ]);
    expect(chips).toEqual([
      { key: "geography", title: "Geography", count: 1 },
      { key: "other", title: "Other", count: 1 },
      { key: "words", title: "Word games", count: 2 },
    ]);
  });

  it("leads with Friends added, and with the type your friends added", () => {
    const chips = catalogChips([
      friendRow("wordle", "wordle", 2, 1),
      row("globle", "globle", 500),
      row("mystery", null, 3),
    ]);
    expect(chips.map((c) => [c.key, c.count])).toEqual([
      ["friends", 1],
      ["words", 1],
      ["geography", 1],
      ["other", 1],
    ]);
  });

  it("has no Friends added chip when it would narrow nothing", () => {
    const none = catalogChips([row("wordle", "wordle", 1), row("globle", "globle", 5)]);
    expect(none.map((c) => c.key)).toEqual(["geography", "words"]);
    const all = catalogChips([friendRow("wordle", "wordle", 1), friendRow("globle", "globle", 2)]);
    expect(all.map((c) => c.key)).toEqual(["geography", "words"]);
  });

  it("has no chip for a lone type, but keeps Friends added", () => {
    expect(
      catalogChips([row("wordle", "wordle", 1), row("connections", "connections", 2)]),
    ).toEqual([]);
    const chips = catalogChips([
      friendRow("wordle", "wordle", 1),
      row("connections", "connections", 2),
    ]);
    expect(chips).toEqual([{ key: "friends", title: "Friends added", count: 1 }]);
  });

  it("breaks ties by registry category order", () => {
    const chips = catalogChips([
      row("a", null, 0),
      row("wordle", "wordle", 0),
      row("globle", "globle", 0),
    ]);
    expect(chips.map((c) => c.key)).toEqual(["words", "geography", "other"]);
  });

  it("is empty for no rows", () => {
    expect(catalogChips([])).toEqual([]);
  });
});

describe("filterCatalogRows", () => {
  const rows = sortCatalogRows([
    friendRow("wordle", "wordle", 1, 3, "Wordle"),
    row("globle", "globle", 5, "Globle"),
    row("mystery", null, 1, "Café Quiz"),
  ]);

  it("returns everything, in order, for no chip", () => {
    expect(filterCatalogRows(rows, null)).toEqual(rows);
  });

  it("narrows to one type", () => {
    expect(ids(filterCatalogRows(rows, "geography"))).toEqual(["globle"]);
  });

  it("narrows to the games a friend added", () => {
    expect(ids(filterCatalogRows(rows, "friends"))).toEqual(["wordle"]);
  });
});

describe("searchCatalog", () => {
  const rows = sortCatalogRows([
    row("globle", "globle", 500, "Globle"),
    friendRow("unlisted", null, 1, 0, "Globe Trot"),
    row("wordle", "wordle", 3, "Wordle"),
    row("mystery", null, 1, "Café Quiz"),
  ]);

  it("returns everything, in order, for a blank search", () => {
    expect(searchCatalog(rows, "  ")).toEqual({ rows, link: null });
  });

  it("is one search over every game: a friend's game first, then everyone's", () => {
    expect(ids(searchCatalog(rows, "glob").rows)).toEqual(["unlisted", "globle"]);
  });

  it("matches anywhere in the name, case and accents folded", () => {
    expect(ids(searchCatalog(rows, "CAFE").rows)).toEqual(["mystery"]);
    expect(ids(searchCatalog(rows, "rdl").rows)).toEqual(["wordle"]);
  });

  it("offers nothing for a name that finds no game", () => {
    expect(searchCatalog(rows, "zork")).toEqual({ rows: [], link: null });
    expect(catalogNoMatch("  zork ")).toBe("No games match “zork”");
  });

  it("finds the game at a pasted link and offers nothing more", () => {
    const found = searchCatalog(rows, "https://www.wordle.example.com/");
    expect(ids(found.rows)).toEqual(["wordle"]);
    expect(found.link).toBeNull();
  });

  it("offers a link no game is at, above anything else on its site", () => {
    const found = searchCatalog(rows, "https://wordle.example.com/daily");
    expect(ids(found.rows)).toEqual(["wordle"]);
    expect(found.link).toEqual({
      host: "wordle.example.com",
      url: "https://wordle.example.com/daily",
      key: "wordle.example.com/daily",
      position: "first",
    });
  });

  it("offers a new site on its own", () => {
    expect(searchCatalog(rows, "playplain.app")).toEqual({
      rows: [],
      link: {
        host: "playplain.app",
        url: "playplain.app",
        key: "playplain.app",
        position: "first",
      },
    });
  });

  it("treats a bare site that finds games as a search by site: the link goes last", () => {
    const found = searchCatalog(rows, "example.com");
    expect(ids(found.rows)).toEqual(["unlisted", "globle", "wordle", "mystery"]);
    expect(found.link?.position).toBe("last");
    // Still being typed: the matches stay put.
    expect(ids(searchCatalog(rows, "wordle.example.co").rows)).toEqual(["wordle"]);
  });

  it("shows the game a link became, once added, in place of the offer", () => {
    const added = game("plain", null, "Plain");
    const withAdded = withLinkGames(rows, [added]);
    const found = searchCatalog(withAdded, "playplain.app", { "playplain.app": "plain" });
    expect(ids(found.rows)).toEqual(["plain"]);
    expect(found.link).toBeNull();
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
    expect(playerCountLine(0)).toBe("No one has added this yet");
    expect(playerCountLine(1)).toBe("Added by 1 person");
    expect(playerCountLine(12)).toBe("Added by 12 people");
  });

  const friends = [
    { userId: "u1", displayName: "Sam" },
    { userId: "u2", displayName: "Alex" },
    { userId: "u3", displayName: "Q" },
  ];

  it("merges both reads into one row per game", () => {
    const listed = game("wordle", "wordle");
    const dgs: DiscoveryGame[] = [
      { game: listed, friends, inMyGames: false },
      { game: game("unlisted", null), friends: friends.slice(0, 1), inMyGames: true },
    ];
    const cgs: CatalogGame[] = [
      { game: listed, playerCount: 40, inMyGames: false },
      { game: game("globle", "globle"), playerCount: 3, inMyGames: true },
    ];
    const rows = mergeCatalogRows(dgs, cgs);
    expect(ids(rows).sort()).toEqual(["globle", "unlisted", "wordle"]);
    const byId = new Map(rows.map((r) => [r.game.id, r]));
    // A friend's game says who, listed or not, and keeps the platform count for the order.
    expect(byId.get("wordle")).toMatchObject({
      subtitle: "Added by 3 friends · Sam, Alex +1",
      friends: 3,
      weight: 40,
      inMyGames: false,
    });
    expect(byId.get("unlisted")).toMatchObject({
      subtitle: "Added by 1 friend · Sam",
      friends: 1,
      weight: 0,
      inMyGames: true,
    });
    // Everyone else's says only how many: the catalog read has no names to show.
    expect(byId.get("globle")).toMatchObject({
      subtitle: "Added by 3 people",
      friends: 0,
      weight: 3,
      inMyGames: true,
    });
  });

  it("adds a game made from a link once, as yours, named by its site", () => {
    const plain = game("plain", null, "Plain");
    const rows = withLinkGames([row("wordle", "wordle", 1)], [plain, plain]);
    expect(ids(rows)).toEqual(["wordle", "plain"]);
    expect(rows[1]).toMatchObject({ subtitle: "plain.example.com", inMyGames: true, friends: 0 });
    expect(withLinkGames(rows, [plain])).toHaveLength(2);
  });
});
