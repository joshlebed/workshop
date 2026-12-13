import { describe, expect, it } from "vitest";
import { adjacent, chooseDestination, excerpt, sectionCount } from "./inbox";

describe("feedback inbox", () => {
  const a = { id: "one", user: { id: "Mira" } };
  const b = { id: "two", user: { id: "Oliver" } };
  const c = { id: "three", user: a.user };

  it("keeps the three open groups disjoint", () => {
    const counts = { inbox: 10, playerLast: 3, mine: 2 };
    expect(sectionCount(counts, "players")).toBe(3);
    expect(sectionCount(counts, "replied")).toBe(5);
    expect(sectionCount(counts, "mine")).toBe(2);
    expect(sectionCount({ inbox: 9, playerLast: 0 }, "replied")).toBe(9);
  });

  it("wraps around the visible rows and handles a thread leaving the filter", () => {
    expect(adjacent([a, b], b.id)).toBe(a);
    expect(adjacent([a, b], a.id, -1)).toBe(b);
    expect(adjacent([a, b], c.id)).toBe(a);
    expect(adjacent([a], a.id)).toBeUndefined();
    expect(adjacent([], undefined)).toBeUndefined();
  });

  it("surfaces the match even near the end of a long private note", () => {
    expect(
      excerpt(
        { source: "Private note", text: `${".".repeat(100)} Score\nboard`, messageId: null },
        "score",
      ),
    ).toBe("Private note / …........... Score board");
  });

  it("replaces only the selected player's thread and allows deselecting it", () => {
    const picked = chooseDestination([a, b], c);
    expect(picked).toEqual([b, c]);
    expect(chooseDestination(picked, c)).toEqual([b]);
    expect(chooseDestination([], a)).toEqual([a]);
  });
});
