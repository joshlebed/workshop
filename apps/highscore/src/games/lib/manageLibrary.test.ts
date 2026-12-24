import type { GamesResponse, MyGame } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  addedLabel,
  fullSwipeOffset,
  libraryEdgeMove,
  libraryMove,
  manageLibraryRoute,
  withGameMoved,
  withGameRestored,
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
