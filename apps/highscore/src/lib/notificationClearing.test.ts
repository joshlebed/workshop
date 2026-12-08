import { describe, expect, it } from "vitest";
import { notificationsToClear, type PresentedNotification } from "./notificationClearing";

const TODAY = "2026-12-08";

function n(id: string, data: Record<string, unknown> | null): PresentedNotification {
  return { id, data };
}

describe("notificationsToClear", () => {
  const presented = [
    n("poke", { kind: "nudge", userId: "u1", gameId: "g1", periodKey: TODAY, url: "x" }),
    n("old-poke", { kind: "nudge", userId: "u1", gameId: "g1", periodKey: "2026-12-01" }),
    n("reminder", { kind: "reminder", url: "highscore:///" }),
    n("challenge-played", { kind: "challenge", userId: "u2", gameId: "g1", periodKey: TODAY }),
    n("challenge-unplayed", { kind: "challenge", userId: "u2", gameId: "g2", periodKey: TODAY }),
    n("challenge-yesterday", {
      kind: "challenge",
      userId: "u3",
      gameId: "g2",
      periodKey: "2026-12-07",
    }),
    n("challenge-tomorrow", {
      kind: "challenge",
      userId: "u3",
      gameId: "g1",
      periodKey: "2026-12-09",
    }),
    n("friend-request", { kind: "friend_request", userId: "u4" }),
    n("friend-accepted", { kind: "friend_accepted", userId: "u4", url: "x" }),
    n("link-joined", { kind: "link_joined", userId: "u4", gameId: "g1", url: "x" }),
    n("legacy-poke", { userId: "u1", gameId: "g1", url: "x" }),
    n("unknown", { kind: "something_new", gameId: "g1", periodKey: TODAY }),
    n("no-data", null),
  ];

  it("clears pokes, reminders, played challenges and earlier days' challenges; keeps the rest", () => {
    expect(notificationsToClear(presented, TODAY, new Set(["g1"]))).toEqual([
      "poke",
      "old-poke",
      "reminder",
      "challenge-played",
      "challenge-yesterday",
    ]);
  });

  it("keeps today's challenges when nothing is known to be played", () => {
    const ids = notificationsToClear(presented, TODAY, new Set());
    expect(ids).not.toContain("challenge-played");
    expect(ids).not.toContain("challenge-unplayed");
    expect(ids).toContain("challenge-yesterday");
  });

  it("keeps a challenge with no day or no game it can check", () => {
    expect(
      notificationsToClear(
        [
          n("no-day", { kind: "challenge", gameId: "g1" }),
          n("no-game", { kind: "challenge", periodKey: TODAY }),
          n("bad-day", { kind: "challenge", gameId: "g1", periodKey: 7 }),
        ],
        TODAY,
        new Set(["g1"]),
      ),
    ).toEqual([]);
  });

  it("is empty for nothing presented", () => {
    expect(notificationsToClear([], TODAY, new Set(["g1"]))).toEqual([]);
  });
});
