import { describe, expect, it } from "vitest";
import { noteSheetShown, openSheetCount } from "./openSheets";

describe("openSheetCount", () => {
  it("counts sheets while they are up, and a release only once", () => {
    const base = openSheetCount();
    const a = noteSheetShown();
    const b = noteSheetShown();
    expect(openSheetCount()).toBe(base + 2);
    a();
    a();
    expect(openSheetCount()).toBe(base + 1);
    b();
    expect(openSheetCount()).toBe(base);
  });
});
