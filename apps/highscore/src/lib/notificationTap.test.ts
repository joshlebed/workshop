import { describe, expect, it } from "vitest";
import { notificationTapUrl } from "./notificationTap";

const today = "2026-12-08";

function challenge(periodKey: string) {
  return {
    kind: "challenge",
    userId: "u1",
    gameId: "g1",
    periodKey,
    url: `highscore:///games/g1?date=${periodKey}`,
  };
}

describe("notificationTapUrl", () => {
  it("opens a challenge on its day while that is the viewer's today", () => {
    expect(notificationTapUrl(challenge(today), today)).toBe(
      "highscore:///games/g1?date=2026-12-08",
    );
  });

  it("opens today for a challenge from a day that is over or a day ahead (C5)", () => {
    expect(notificationTapUrl(challenge("2026-12-07"), today)).toBe(
      "highscore:///games/g1?date=2026-12-08",
    );
    expect(notificationTapUrl(challenge("2026-12-09"), today)).toBe(
      "highscore:///games/g1?date=2026-12-08",
    );
  });

  it("keeps a poke's day and every other url as sent", () => {
    expect(
      notificationTapUrl(
        { kind: "nudge", periodKey: "2026-12-07", url: "highscore:///games/g1?date=2026-12-07" },
        today,
      ),
    ).toBe("highscore:///games/g1?date=2026-12-07");
    expect(notificationTapUrl({ kind: "friend_request", url: "highscore:///profile" }, today)).toBe(
      "highscore:///profile",
    );
    expect(notificationTapUrl({ kind: "challenge", periodKey: "2026-12-07" }, today)).toBeNull();
    expect(notificationTapUrl(null, today)).toBeNull();
    // A challenge url without a day is left alone.
    expect(
      notificationTapUrl(
        { kind: "challenge", periodKey: "2026-12-07", url: "highscore:///games/g1" },
        today,
      ),
    ).toBe("highscore:///games/g1");
  });
});
