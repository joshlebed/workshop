import { describe, expect, it } from "vitest";
import { searchCatalog } from "./catalogSections";
import { isListdleLink } from "./listdle";

describe("isListdleLink", () => {
  it("is any page on Listdle, however the link is written", () => {
    for (const text of [
      "https://listdle.com/games/krillion",
      " HTTPS://www.Listdle.com/games/krillion/?ref=x#play ",
      "listdle.com/games/krillion",
      "listdle.com",
      "http://listdle.com:8080/",
      "https://m.listdle.com/games/krillion",
      "https://l.facebook.com/l.php?u=https%3A%2F%2Flistdle.com%2Fgames%2Fkrillion",
    ]) {
      expect(isListdleLink(text), text).toBe(true);
    }
  });

  it("is not a name, a game's own link or a site that only mentions Listdle", () => {
    for (const text of [
      "",
      "listdle",
      "krillion",
      "https://krillion.example/",
      "https://www.nytimes.com/games/wordle",
      "https://notlistdle.com/games/krillion",
      "https://listdle.com.example/games/krillion",
      "https://example.com/?from=https://listdle.com/games/krillion",
      "https://listdle.com@example.com/",
    ]) {
      expect(isListdleLink(text), text).toBe(false);
    }
  });
});

describe("searchCatalog with a Listdle link", () => {
  it("offers nothing to add, and still offers any other new link", () => {
    expect(searchCatalog([], "https://listdle.com/games/krillion")).toEqual({
      rows: [],
      link: null,
    });
    expect(searchCatalog([], "https://playplain.app/today").link?.url).toBe(
      "https://playplain.app/today",
    );
  });
});
