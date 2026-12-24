import { describe, expect, it } from "vitest";
import {
  forgetPendingPlay,
  getPendingPlay,
  pendingPlayOnReturn,
  setPendingPlay,
} from "./pendingPlay";

describe("pending play", () => {
  it("is dropped by forgetPendingPlay (leaving an account)", () => {
    setPendingPlay({ itemId: "g1", periodKey: "2026-12-08", scope: "games" });
    expect(getPendingPlay()).toEqual({ itemId: "g1", periodKey: "2026-12-08", scope: "games" });
    forgetPendingPlay();
    expect(getPendingPlay()).toBeNull();
  });

  it("asks only the surface that armed it, on the same day, for a game with no score", () => {
    const play = { itemId: "g1", periodKey: "2026-12-08", scope: "games" };
    const now = { scope: "games", today: "2026-12-08", hasScore: () => false };
    expect(pendingPlayOnReturn(play, now)).toBe("ask");
    expect(pendingPlayOnReturn(null, now)).toBe("leave");
    expect(pendingPlayOnReturn(play, { ...now, scope: "trial:g1" })).toBe("leave");
    // Played before midnight, back after it: that result is not today's.
    expect(pendingPlayOnReturn(play, { ...now, today: "2026-12-09" })).toBe("drop");
    expect(pendingPlayOnReturn(play, { ...now, hasScore: (id) => id === "g1" })).toBe("drop");
  });
});
