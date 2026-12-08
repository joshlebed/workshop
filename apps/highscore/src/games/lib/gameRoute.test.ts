import { describe, expect, it } from "vitest";
import { gameRoute } from "./gameRoute";

describe("gameRoute", () => {
  it("is the bare detail URL without options", () => {
    expect(gameRoute("g1")).toBe("/games/g1");
  });

  it("adds the day", () => {
    expect(gameRoute("g1", "2026-12-08")).toBe("/games/g1?date=2026-12-08");
  });

  it("adds the challenge token as `challenge`, with or without a day", () => {
    expect(gameRoute("g1", "2026-12-08", "tok")).toBe("/games/g1?date=2026-12-08&challenge=tok");
    expect(gameRoute("g1", undefined, "tok")).toBe("/games/g1?challenge=tok");
  });

  it("encodes every part", () => {
    expect(gameRoute("a/b", "x y", "t&k")).toBe("/games/a%2Fb?date=x%20y&challenge=t%26k");
  });
});
