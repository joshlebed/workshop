import { describe, expect, it } from "vitest";
import { linkQuery } from "./linkQuery";

describe("linkQuery", () => {
  it("is null for a name", () => {
    for (const text of ["", "  ", "wordle", "mini crossword", "st. louis", "v1.2", "3.5"]) {
      expect(linkQuery(text), text).toBeNull();
    }
  });

  it("is null for things with a dot that are not a web link", () => {
    for (const text of ["sam@example.com", "mailto:sam@example.com", "localhost:8080", "a.b"]) {
      expect(linkQuery(text), text).toBeNull();
    }
  });

  it("reads a bare site", () => {
    expect(linkQuery(" Globle-Game.com ")).toEqual({
      key: "globle-game.com",
      host: "globle-game.com",
      url: "Globle-Game.com",
      hasPath: false,
    });
  });

  it("keys a known other address of a game to that game", () => {
    expect(linkQuery("wordle.com")).toMatchObject({
      key: "nytimes.com/games/wordle",
      host: "wordle.com",
    });
  });

  it("reads a pasted link, dropping the scheme and www from the site", () => {
    expect(linkQuery("https://www.nytimes.com/games/wordle/index.html?x=1")).toMatchObject({
      key: "nytimes.com/games/wordle/index.html",
      host: "nytimes.com",
      hasPath: true,
    });
  });

  it("does not count a trailing slash or a query as a page", () => {
    expect(linkQuery("https://globle-game.com/")?.hasPath).toBe(false);
    expect(linkQuery("globle-game.com?ref=x")?.hasPath).toBe(false);
    expect(linkQuery("globle-game.com/play")?.hasPath).toBe(true);
  });
});
