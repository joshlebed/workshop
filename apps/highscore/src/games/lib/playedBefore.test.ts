import type { Game, PlayedBeforeGame } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  PLAYED_BEFORE_ROUTE,
  parsePlayedBefore,
  pastGamesCount,
  pastGamesLine,
  pastScoresLine,
} from "./playedBefore";

const game = (id: string): Game => ({
  id,
  url: `https://${id}.example.com`,
  normalizedUrl: `${id}.example.com`,
  title: id,
  iconUrl: null,
  gameKey: null,
  scoreDirection: "desc",
  scoreSpec: null,
  summarySpec: null,
  hasParser: true,
  createdAt: "2026-01-01T00:00:00.000Z",
});
const past = (id: string, scoreCount = 1): PlayedBeforeGame => ({ game: game(id), scoreCount });

describe("parsePlayedBefore", () => {
  it("reads the server's list and keeps the whole game", () => {
    expect(parsePlayedBefore([past("plain", 3)])).toEqual([past("plain", 3)]);
    expect(parsePlayedBefore([])).toEqual([]);
  });

  it("is unknown, not empty, from a server without it or one it can't read", () => {
    expect(parsePlayedBefore(undefined)).toBeUndefined();
    expect(parsePlayedBefore({ games: [] })).toBeUndefined();
    expect(parsePlayedBefore([{ game: { id: "plain" }, scoreCount: 1 }])).toBeUndefined();
    expect(parsePlayedBefore([{ ...past("plain"), scoreCount: "3" }])).toBeUndefined();
  });
});

describe("Manage library's last line", () => {
  it("counts past games, less any already back in My Games", () => {
    const list = [past("a"), past("b"), past("c")];
    expect(pastGamesCount(list, new Set())).toBe(3);
    expect(pastGamesCount(list, new Set(["b", "wordle"]))).toBe(2);
    expect(pastGamesCount([], new Set())).toBe(0);
    expect(pastGamesCount(undefined, new Set())).toBe(0);
  });

  it("reads as a sentence for one game and for several", () => {
    expect(pastGamesLine(1)).toBe("1 game you played before");
    expect(pastGamesLine(4)).toBe("4 games you played before");
  });

  it("opens Find games with the chip selected", () => {
    expect(PLAYED_BEFORE_ROUTE).toBe("/games/add?chip=past");
  });
});

it("says a past game's scores are kept", () => {
  expect(pastScoresLine(1)).toBe("Your 1 score comes back");
  expect(pastScoresLine(14)).toBe("Your 14 scores come back");
});
