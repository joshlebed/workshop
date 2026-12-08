import { describe, expect, it } from "vitest";
import { createForegroundDetector } from "./foreground";

describe("createForegroundDetector", () => {
  it("fires once per return from the background", () => {
    const cameBack = createForegroundDetector();
    expect(cameBack("inactive")).toBe(false);
    expect(cameBack("background")).toBe(false);
    expect(cameBack("active")).toBe(true);
    // A second 'active' without leaving again is the same foreground.
    expect(cameBack("active")).toBe(false);
  });

  it("counts background → inactive → active as one return", () => {
    const cameBack = createForegroundDetector();
    cameBack("background");
    expect(cameBack("inactive")).toBe(false);
    expect(cameBack("active")).toBe(true);
  });

  it("ignores a trip through inactive only (permission dialog, Control Center)", () => {
    const cameBack = createForegroundDetector();
    expect(cameBack("inactive")).toBe(false);
    expect(cameBack("active")).toBe(false);
  });
});
