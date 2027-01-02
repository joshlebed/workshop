import type { GameStandingsEntry } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import { friendsOnBoard, viewerScore } from "./boardEntries";

function entry(userId: string, over: Partial<GameStandingsEntry> = {}): GameStandingsEntry {
  return {
    userId,
    displayName: userId,
    avatarVersion: null,
    scoreRaw: `${userId}'s result`,
    scoreValue: 3,
    rank: 1,
    updatedAt: null,
    reactions: [],
    ...over,
  };
}
const me = { userId: "me", displayName: "Avery" };

describe("viewerScore", () => {
  it("finds my own score", () => {
    const mine = entry("me");
    expect(viewerScore([entry("sam"), mine], "me")).toEqual({
      myEntry: mine,
      myScore: "me's result",
    });
  });

  it("finds a shared score someone else owns", () => {
    const shared = entry("maya", { playedWith: [me] });
    expect(viewerScore([entry("sam"), shared], "me")).toEqual({
      myEntry: shared,
      myScore: "maya's result",
    });
  });

  it("is not a score while the row has no result", () => {
    for (const scoreRaw of [null, ""]) {
      expect(viewerScore([entry("me", { scoreRaw })], "me").myScore).toBeNull();
    }
  });

  it("does not count an invitation I have not answered", () => {
    const invited = entry("maya", { inviteId: "i1" });
    expect(viewerScore([invited], "me")).toEqual({ myEntry: undefined, myScore: null });
  });

  it("finds nothing signed out", () => {
    expect(viewerScore([entry("sam")], undefined).myEntry).toBeUndefined();
  });
});

describe("friendsOnBoard", () => {
  it("leaves out my own and shared rows, and strangers shown through a teammate", () => {
    const rows = [
      entry("me"),
      entry("maya", { playedWith: [me] }),
      entry("jordan", { viaTeammate: true, playedWith: [{ userId: "alex", displayName: "Alex" }] }),
      entry("sam"),
    ];
    expect(friendsOnBoard(rows, "me").map((e) => e.userId)).toEqual(["sam"]);
  });
});
