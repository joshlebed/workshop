import { describe, expect, it } from "vitest";
import { forgetPendingPlay, getPendingPlay, setPendingPlay } from "./pendingPlay";

describe("pending play", () => {
  it("is dropped by forgetPendingPlay (leaving an account)", () => {
    setPendingPlay({ itemId: "g1", periodKey: "2026-12-08", scope: "games" });
    expect(getPendingPlay()).toEqual({ itemId: "g1", periodKey: "2026-12-08", scope: "games" });
    forgetPendingPlay();
    expect(getPendingPlay()).toBeNull();
  });
});
