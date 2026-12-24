import type { GamesResponse, MyGame } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  addedLabel,
  fullSwipeOffset,
  LIBRARY_VIEW,
  type LibrarySort,
  type LibraryViewState,
  libraryChips,
  libraryEdgeMove,
  libraryMove,
  libraryPlace,
  libraryRowLine,
  librarySortOptions,
  libraryView,
  manageLibraryRoute,
  narrowedHint,
  orderSavedMessage,
  restoredMessage,
  reverseSortLabel,
  sortedHint,
  sortLabel,
  sortLibrary,
  withGameMoved,
  withGameRestored,
  withOrder,
  withoutGame,
} from "./manageLibrary";

function game(id: string): MyGame {
  return { gameId: id, position: null, addedAt: "2026-12-01T00:00:00.000Z" } as MyGame;
}
function list(...ids: string[]): GamesResponse {
  return { periodKey: "2026-12-24", games: ids.map(game) };
}
const ids = (l: GamesResponse) => l.games.map((g) => g.gameId);

describe("manageLibraryRoute", () => {
  it("names the game to open at, encoded", () => {
    expect(manageLibraryRoute()).toBe("/games/manage");
    expect(manageLibraryRoute("a/b")).toBe("/games/manage?game=a%2Fb");
  });
});

describe("removing and undoing", () => {
  it("takes the game out and remembers where it sat", () => {
    const { list: next, removed } = withoutGame(list("a", "b", "c"), "b");
    expect(ids(next)).toEqual(["a", "c"]);
    expect(removed?.index).toBe(1);
    expect(removed?.game.gameId).toBe("b");
  });

  it("leaves the list alone for a game that is not in it", () => {
    const before = list("a");
    expect(withoutGame(before, "x")).toEqual({ list: before, removed: null });
  });

  it("puts the game back in its place", () => {
    const { list: next, removed } = withoutGame(list("a", "b", "c"), "b");
    expect(removed && ids(withGameRestored(next, removed))).toEqual(["a", "b", "c"]);
  });

  it("names the games either side of it", () => {
    const { games } = list("a", "b", "c");
    expect(libraryPlace(games, "a")).toEqual({ beforeGameId: null, afterGameId: "b" });
    expect(libraryPlace(games, "b")).toEqual({ beforeGameId: "a", afterGameId: "c" });
    expect(libraryPlace(games, "c")).toEqual({ beforeGameId: "b", afterGameId: null });
    // Two nulls would tell the server it has no place at all.
    expect(libraryPlace(list("a").games, "a")).toBeNull();
    expect(libraryPlace(games, "x")).toBeNull();
  });

  it("says the number only when there is one to say", () => {
    expect(restoredMessage("Wordle", 1)).toBe("Wordle is back at number 2");
    expect(restoredMessage("Wordle", -1)).toBe("Wordle is back");
  });

  it("puts it at the end of a list that got shorter, and never twice", () => {
    const removed = { game: game("z"), index: 5 };
    expect(ids(withGameRestored(list("a"), removed))).toEqual(["a", "z"]);
    expect(ids(withGameRestored(list("a", "z"), removed))).toEqual(["a", "z"]);
  });
});

describe("moving", () => {
  it("moves a game in the cached list", () => {
    expect(ids(withGameMoved(list("a", "b", "c"), "c", 0))).toEqual(["c", "a", "b"]);
    expect(ids(withGameMoved(list("a", "b", "c"), "x", 0))).toEqual(["a", "b", "c"]);
  });

  it("names the neighbours the server places the game between", () => {
    const games = list("a", "b", "c", "d").games;
    expect(libraryMove(games, 3, 1)).toEqual({
      gameId: "d",
      toIndex: 1,
      beforeGameId: "a",
      afterGameId: "b",
    });
    expect(libraryMove(games, 1, 1)).toBeNull();
    expect(libraryMove(games, 9, 0)).toBeNull();
  });

  it("moves to either end, and not when already there", () => {
    const games = list("a", "b", "c").games;
    expect(libraryEdgeMove(games, "b", "top")).toEqual({
      gameId: "b",
      toIndex: 0,
      beforeGameId: null,
      afterGameId: "a",
    });
    expect(libraryEdgeMove(games, "b", "bottom")).toEqual({
      gameId: "b",
      toIndex: 2,
      beforeGameId: "c",
      afterGameId: null,
    });
    expect(libraryEdgeMove(games, "a", "top")).toBeNull();
    expect(libraryEdgeMove(games, "c", "bottom")).toBeNull();
    expect(libraryEdgeMove(games, "x", "top")).toBeNull();
  });
});

describe("swipe", () => {
  it("removes past a little over half the row, and never inside the Remove button", () => {
    expect(fullSwipeOffset(400)).toBe(-220);
    expect(fullSwipeOffset(200)).toBe(-132);
  });
});

describe("addedLabel", () => {
  const now = new Date(2026, 11, 24);
  it("drops the year for this year", () => {
    expect(addedLabel(new Date(2026, 11, 3).toISOString(), now)).toBe("Added Dec 3");
    expect(addedLabel(new Date(2025, 0, 9).toISOString(), now)).toBe("Added Jan 9, 2025");
  });
  it("says nothing for an unreadable date", () => {
    expect(addedLabel("nope", now)).toBe("");
  });
});

describe("saving a whole order", () => {
  it("follows the server's rule: listed first, strangers ignored, the rest after", () => {
    const before = list("a", "b", "c", "d");
    expect(ids(withOrder(before, ["d", "x", "b", "a", "c"]))).toEqual(["d", "b", "a", "c"]);
    expect(ids(withOrder(before, ["c"]))).toEqual(["c", "a", "b", "d"]);
    expect(ids(before)).toEqual(["a", "b", "c", "d"]);
  });

  it("goes back exactly with the earlier ids", () => {
    const before = list("a", "b", "c");
    expect(ids(withOrder(withOrder(before, ["c", "b", "a"]), ids(before)))).toEqual(ids(before));
  });
});

// In my order: Wordle, Áglobe, Spelling Bee, Dartle.
function played(
  title: string,
  url: string,
  gameKey: string | null,
  recentScoreCount: number,
  lastPlayedOn: string | null,
  addedAt: string,
): MyGame {
  return {
    gameId: title,
    position: null,
    addedAt,
    game: { id: title, title, url, normalizedUrl: url.replace("https://", ""), gameKey },
    recentScoreCount,
    lastPlayedOn,
  } as MyGame;
}
const wordle = played(
  "Wordle",
  "https://nytimes.com/games/wordle",
  "wordle",
  12,
  "2026-12-24",
  "2026-12-03T00:00:00.000Z",
);
const globe = played(
  "Áglobe",
  "https://globe.example.com",
  "globle",
  0,
  "2026-10-01",
  "2026-12-20T00:00:00.000Z",
);
const bee = played(
  "Spelling Bee",
  "https://nytimes.com/puzzles/bee",
  "wordle",
  12,
  "2026-12-23",
  "2025-01-09T12:00:00.000Z",
);
const dartle = played(
  "Dartle",
  "https://dartle.example.com",
  null,
  0,
  null,
  "2026-12-10T00:00:00.000Z",
);
const library = [wordle, globe, bee, dartle];
// The same library from a server without the play counts.
const uncounted = library.map(({ recentScoreCount: _n, lastPlayedOn: _d, ...g }) => g as MyGame);
const titles = (games: MyGame[]) => games.map((g) => g.gameId);

describe("sorting", () => {
  const cases: [LibrarySort, string[], string[]][] = [
    // Ties go A to Z in both directions.
    [
      "plays",
      ["Spelling Bee", "Wordle", "Áglobe", "Dartle"],
      ["Áglobe", "Dartle", "Spelling Bee", "Wordle"],
    ],
    // Never played: last, and first once reversed.
    [
      "recent",
      ["Wordle", "Spelling Bee", "Áglobe", "Dartle"],
      ["Dartle", "Áglobe", "Spelling Bee", "Wordle"],
    ],
    [
      "added",
      ["Áglobe", "Dartle", "Wordle", "Spelling Bee"],
      ["Spelling Bee", "Wordle", "Dartle", "Áglobe"],
    ],
    [
      "name",
      ["Áglobe", "Dartle", "Spelling Bee", "Wordle"],
      ["Wordle", "Spelling Bee", "Dartle", "Áglobe"],
    ],
  ];
  it.each(cases)("%s, both ways", (sort, forward, backward) => {
    expect(titles(sortLibrary(library, sort, false))).toEqual(forward);
    expect(titles(sortLibrary(library, sort, true))).toEqual(backward);
  });

  it("leaves my order alone, and never reorders the list it was given", () => {
    expect(sortLibrary(library, "manual", true)).toEqual(library);
    sortLibrary(library, "name", false);
    expect(titles(library)).toEqual(["Wordle", "Áglobe", "Spelling Bee", "Dartle"]);
  });

  it("offers five sorts, and only the three it can do without play counts", () => {
    expect(librarySortOptions(library).map((o) => [o.title, o.caption])).toEqual([
      ["My order", "The order home uses"],
      ["Most played", "Scores you posted in the last 30 days"],
      ["Recently played", "When you last posted"],
      ["Date added", "Newest first"],
      ["Name", "A to Z"],
    ]);
    expect(librarySortOptions(uncounted).map((o) => o.key)).toEqual(["manual", "added", "name"]);
  });

  it("names the sort on the button, in the line, in the toast and the other way round", () => {
    expect(sortLabel("manual", false)).toBe("My order");
    expect(reverseSortLabel("manual", false)).toBeNull();
    expect(sortLabel("recent", true)).toBe("Longest unplayed");
    expect(reverseSortLabel("plays", false)).toBe("Reverse: least played");
    expect(reverseSortLabel("plays", true)).toBe("Reverse: most played");
    expect(reverseSortLabel("name", false)).toBe("Reverse: Z to A");
    expect(sortedHint("added", true)).toBe("Sorted by oldest added. Home keeps your order.");
    expect(orderSavedMessage("name", false)).toBe("Your order now follows A to Z");
  });
});

describe("the line under a game", () => {
  const now = new Date(2026, 11, 24);
  const line = (game: MyGame, sort: LibrarySort) => libraryRowLine(game, sort, "2026-12-24", now);

  it("is the number the sort goes by", () => {
    for (const sort of ["manual", "plays", "name"] as const) {
      expect(line(wordle, sort)).toBe("12 scores in 30 days");
      expect(line(dartle, sort)).toBe("No scores in 30 days");
    }
    expect(line({ ...wordle, recentScoreCount: 1 }, "manual")).toBe("1 score in 30 days");
    expect(line(bee, "added")).toBe("Added Jan 9, 2025");
  });

  it("says when a game was last played", () => {
    expect(line(wordle, "recent")).toBe("Played today");
    expect(line(bee, "recent")).toBe("Played yesterday");
    expect(line({ ...bee, lastPlayedOn: "2026-12-21" }, "recent")).toBe("Played 3 days ago");
    expect(line(dartle, "recent")).toBe("Never played");
    // Posted for a day this device's clock has not reached.
    expect(line({ ...bee, lastPlayedOn: "2026-12-25" }, "recent")).toBe("Played today");
  });

  it("falls back to the date added on a server without the counts", () => {
    expect(line(uncounted[2] as MyGame, "manual")).toBe("Added Jan 9, 2025");
  });
});

describe("chips", () => {
  it("leads with Friends play, then each type in the library, the biggest first", () => {
    expect(libraryChips(library, new Set(["Dartle", "elsewhere"]))).toEqual([
      { key: "friends", label: "Friends play 1" },
      { key: "words", label: "Word games 2" },
      { key: "geography", label: "Geography 1" },
      { key: "other", label: "Other 1" },
    ]);
  });

  it("offers no chip that would not narrow the list", () => {
    expect(libraryChips([wordle, bee], new Set())).toEqual([]);
    expect(libraryChips([wordle, bee], new Set(["Wordle", "Spelling Bee"]))).toEqual([]);
  });
});

describe("what a state shows and allows", () => {
  const friends = new Set(["Áglobe"]);
  const show = (state: Partial<LibraryViewState>, games = library) =>
    libraryView(games, { ...LIBRARY_VIEW, ...state }, friends);

  it("reorders only the whole list in my order", () => {
    expect(show({})).toMatchObject({ games: library, reorderable: true, narrowed: false });
    expect(show({ query: "  " }).reorderable).toBe(true);
    expect(show({ sort: "name" })).toMatchObject({ reorderable: false, narrowed: false });
    expect(show({ query: "wordle" })).toMatchObject({ reorderable: false, narrowed: true });
    expect(show({ chip: "words" })).toMatchObject({ reorderable: false, narrowed: true });
  });

  it("finds a name or a site, folding case and accents, in my order", () => {
    expect(titles(show({ query: "AGLOBE" }).games)).toEqual(["Áglobe"]);
    expect(titles(show({ query: "nytimes" }).games)).toEqual(["Wordle", "Spelling Bee"]);
    expect(show({ query: "zzz" }).games).toEqual([]);
    expect(narrowedHint(2, 4)).toBe("Showing 2 of 4. Clear the filter to reorder.");
  });

  it("narrows by chip, with a search and a sort on top", () => {
    expect(titles(show({ chip: "friends" }).games)).toEqual(["Áglobe"]);
    expect(titles(show({ chip: "words", sort: "name" }).games)).toEqual(["Spelling Bee", "Wordle"]);
    expect(titles(show({ chip: "words", query: "bee" }).games)).toEqual(["Spelling Bee"]);
  });

  it("drops a chip or a sort the library can no longer show", () => {
    const wordsOnly = show({ chip: "geography" }, [wordle, bee]);
    expect(wordsOnly).toMatchObject({ chip: null, narrowed: false, reorderable: true });
    expect(show({ sort: "plays" }, uncounted)).toMatchObject({ sort: "manual", reorderable: true });
  });
});
