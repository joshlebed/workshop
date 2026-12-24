import type { CatalogGame, DiscoveryGame, Game } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  catalogChipLabel,
  catalogChips,
  catalogNoMatch,
  filterCatalogRows,
  friendsPlayLine,
  gameAboutLine,
  mergeCatalogRows,
  playerCountLine,
  popularCatalogRows,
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
  playedBefore: false,
});

/** A row you have scores for and no longer have in My Games. */
const pastRow = (id: string, key: string | null, weight = 0) => ({
  ...row(id, key, weight),
  playedBefore: true,
});

/** A row `friends` of your friends play. */
const friendRow = (id: string, key: string | null, friends: number, weight = 0, title = id) => ({
  ...row(id, key, weight, title),
  friends,
});

const ids = (rows: { game: { id: string } }[]) => rows.map((r) => r.game.id);

describe("gameAboutLine", () => {
  const about = (gameKey: string | null, url: string, title: string) =>
    gameAboutLine({ ...game("x", gameKey, title), url });

  it("is the type and the site", () => {
    expect(about("wordle", "https://www.nytimes.com/games/wordle/index.html", "Wordle")).toBe(
      "Word games · nytimes.com",
    );
  });

  it("shows only what is known", () => {
    // No type, a name that is only the site, and an address that is not one.
    expect(about(null, "https://tidepool.example/play", "Tidepool")).toBe("tidepool.example");
    expect(about(null, "https://Tidepool.example/play", "tidepool.example")).toBeNull();
    expect(about("wordle", "wordle", "Wordle")).toBe("Word games");
  });
});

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

  it("puts what your friends play first, then what everyone plays", () => {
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

  it("leads with Friends play, and with the type your friends play", () => {
    const chips = catalogChips([
      friendRow("wordle", "wordle", 2, 1),
      row("globle", "globle", 500),
      row("mystery", null, 3),
    ]);
    expect(chips.map((c) => [c.key, c.count])).toEqual([
      ["friends", 1],
      ["popular", null],
      ["words", 1],
      ["geography", 1],
      ["other", 1],
    ]);
  });

  it("has no Friends play chip when it would narrow nothing", () => {
    const none = catalogChips([row("wordle", "wordle", 1), row("globle", "globle", 5)]);
    expect(none.map((c) => c.key)).toEqual(["geography", "words"]);
    const all = catalogChips([friendRow("wordle", "wordle", 1), friendRow("globle", "globle", 2)]);
    expect(all.map((c) => c.key)).toEqual(["geography", "words"]);
  });

  it("has no chip for a lone type, but keeps Friends play", () => {
    expect(
      catalogChips([row("wordle", "wordle", 1), row("connections", "connections", 2)]),
    ).toEqual([]);
    const chips = catalogChips([
      friendRow("wordle", "wordle", 1, 3),
      row("connections", "connections", 2),
    ]);
    expect(chips).toEqual([{ key: "friends", title: "Friends play", count: 1 }]);
  });

  it("offers Popular only when friends' games keep the list out of player order", () => {
    const keys = (rows: Parameters<typeof catalogChips>[0]) => catalogChips(rows).map((c) => c.key);
    const globle = row("globle", "globle", 500);
    expect(keys([friendRow("wordle", "wordle", 1, 3), globle])).toContain("popular");
    // Already most played first: with no friends' games, or with theirs on top.
    expect(keys([row("wordle", "wordle", 3), globle])).not.toContain("popular");
    expect(keys([friendRow("wordle", "wordle", 1, 900), globle])).not.toContain("popular");
  });

  it("does not offer Popular to reorder only games you already have", () => {
    const mine = [
      { ...friendRow("wordle", "wordle", 1, 3), inMyGames: true },
      row("globle", "globle", 500, "globle", true),
    ];
    const rows = [row("connections", "connections", 9), ...mine];
    const popular = (added: string[]) =>
      catalogChips(rows, { added }).some((c) => c.key === "popular");
    expect(popular([])).toBe(false);
    // Added on this visit, they keep their place, so there is an order to change.
    expect(popular(["wordle", "globle"])).toBe(true);
  });

  it("runs Friends play, Popular, Played before, then the types", () => {
    const chips = catalogChips([
      friendRow("wordle", "wordle", 1, 3),
      row("globle", "globle", 500),
      pastRow("mystery", null),
    ]);
    expect(chips.map(catalogChipLabel)).toEqual([
      "Friends play 1",
      "Popular",
      "Played before 1",
      "Word games 1",
      "Geography 1",
      "Other 1",
    ]);
  });

  it("counts the past games still to add, and keeps the chip while it is chosen", () => {
    const rows = [pastRow("a", null), pastRow("b", null), row("wordle", "wordle", 3)];
    const past = (options: Parameters<typeof catalogChips>[1]) =>
      catalogChips(rows, options).find((c) => c.key === "past")?.count;
    expect(past({})).toBe(2);
    // Added on this visit, before and after the server knows.
    expect(past({ added: ["a"] })).toBe(1);
    expect(past({ added: ["a", "b"] })).toBeUndefined();
    expect(past({ added: ["a", "b"], selected: "past" })).toBe(0);
    expect(
      catalogChips([{ ...pastRow("a", null), inMyGames: true }]).some((c) => c.key === "past"),
    ).toBe(false);
    // Nothing played before: no chip, even if the screen was opened on it.
    expect(
      catalogChips([row("wordle", "wordle", 3)], { selected: "past" }).some(
        (c) => c.key === "past",
      ),
    ).toBe(false);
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

  it("narrows to the games a friend plays", () => {
    expect(ids(filterCatalogRows(rows, "friends"))).toEqual(["wordle"]);
  });

  it("narrows to the games played before", () => {
    const withPast = [...rows, pastRow("plain", null)];
    expect(ids(filterCatalogRows(withPast, "past"))).toEqual(["plain"]);
  });

  it("keeps a game added by link under any chip", () => {
    for (const chip of ["past", "geography", "friends"] as const) {
      const without = ids(filterCatalogRows(rows, chip));
      expect(without).not.toContain("mystery");
      expect(ids(filterCatalogRows(rows, chip, ["mystery"]))).toEqual([...without, "mystery"]);
    }
  });
});

describe("popularCatalogRows", () => {
  const rows = [
    { ...friendRow("wordle", "wordle", 3, 40), subtitle: "3 friends · Sam, Alex +1" },
    { ...friendRow("unlisted", null, 2), subtitle: "2 friends · Sam & Alex" },
    { ...pastRow("past", null, 9), subtitle: "Your 4 scores come back" },
    { ...row("globle", "globle", 500), subtitle: "500 players" },
    { ...row("owned", null, 900, "Owned", true), subtitle: "900 players" },
  ];

  it("orders by player count, with a game you have still last", () => {
    expect(ids(popularCatalogRows(rows))).toEqual([
      "globle",
      "wordle",
      "past",
      "unlisted",
      "owned",
    ]);
    expect(ids(popularCatalogRows(rows, ["owned"]))[0]).toBe("owned");
  });

  it("shows the number it orders by, and leaves the other lines alone", () => {
    const lines = Object.fromEntries(popularCatalogRows(rows).map((r) => [r.game.id, r.subtitle]));
    expect(lines).toMatchObject({
      wordle: "40 players",
      unlisted: "2 friends · Sam & Alex",
      past: "Your 4 scores come back",
    });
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
      path: "/daily",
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
        path: null,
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
    expect(playerCountLine(0)).toBe("No players yet");
    expect(playerCountLine(1)).toBe("1 player");
    expect(playerCountLine(12)).toBe("12 players");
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
      subtitle: "3 friends · Sam, Alex +1",
      friends: 3,
      weight: 40,
      inMyGames: false,
    });
    expect(byId.get("unlisted")).toMatchObject({
      subtitle: "1 friend · Sam",
      friends: 1,
      weight: 0,
      inMyGames: true,
    });
    // Everyone else's says only how many: the catalog read has no names to show.
    expect(byId.get("globle")).toMatchObject({
      subtitle: "3 players",
      friends: 0,
      weight: 3,
      inMyGames: true,
    });
  });

  it("marks the games played before, listed, a friend's or in neither read", () => {
    const wordle = game("wordle", "wordle");
    const theirs = game("theirs", null);
    const gone = game("gone", null);
    const rows = mergeCatalogRows(
      [{ game: theirs, friends, inMyGames: false }],
      [
        { game: wordle, playerCount: 40, inMyGames: false },
        { game: game("globle", "globle"), playerCount: 3, inMyGames: false },
      ],
      [
        { game: wordle, scoreCount: 14 },
        { game: theirs, scoreCount: 2 },
        { game: gone, scoreCount: 1 },
      ],
    );
    const byId = new Map(rows.map((r) => [r.game.id, r]));
    expect(byId.get("wordle")).toMatchObject({
      subtitle: "Your 14 scores come back",
      weight: 40,
      playedBefore: true,
    });
    expect(byId.get("theirs")).toMatchObject({ friends: 3, playedBefore: true });
    expect(byId.get("gone")).toMatchObject({
      subtitle: "Your 1 score comes back",
      weight: 0,
      inMyGames: false,
      playedBefore: true,
    });
    expect(byId.get("globle")?.playedBefore).toBe(false);
  });

  it("adds a game made from a link once, as yours", () => {
    const plain = game("plain", null, "Plain");
    const rows = withLinkGames([row("wordle", "wordle", 1)], [plain, plain]);
    expect(ids(rows)).toEqual(["wordle", "plain"]);
    expect(rows[1]).toMatchObject({ subtitle: null, inMyGames: true, friends: 0 });
    expect(withLinkGames(rows, [plain])).toHaveLength(2);
  });
});
