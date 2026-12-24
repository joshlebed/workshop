import { describe, expect, it } from "vitest";
import type { PendingScore } from "./pendingScores";
import { isBeingAdded, playStartsTrial, readTrialGame, serializeTrialGame } from "./trialGame";

const game = { id: "g1", title: "Framed", url: "https://framed.wtf" };
const raw = serializeTrialGame({ userId: "me", day: "2026-12-24" }, game);

describe("readTrialGame", () => {
  it("returns the game to the account that tried it, that day", () => {
    expect(readTrialGame(raw, "me", "2026-12-24")).toEqual(game);
  });

  it("is over when the day ends, and is nobody else's", () => {
    expect(readTrialGame(raw, "me", "2026-12-25")).toBeNull();
    expect(readTrialGame(raw, "someone-else", "2026-12-24")).toBeNull();
    expect(readTrialGame(raw, undefined, "2026-12-24")).toBeNull();
  });

  it("stores only what the row needs", () => {
    const full = { ...game, iconUrl: "x", gameKey: "framed" };
    expect(JSON.parse(serializeTrialGame({ userId: "me", day: "d" }, full))).toEqual({
      userId: "me",
      day: "d",
      game,
    });
  });

  it("reads anything unexpected as no trial", () => {
    for (const bad of [null, "", "{", "null", "[]", '{"userId":"me","day":"2026-12-24"}']) {
      expect(readTrialGame(bad, "me", "2026-12-24")).toBeNull();
    }
  });
});

describe("playStartsTrial", () => {
  const outside = { inLibrary: false, beingAdded: false, postedToday: false };
  it("only for a game outside My Games with nothing posted today", () => {
    expect(playStartsTrial(outside)).toBe(true);
    expect(playStartsTrial({ ...outside, inLibrary: true })).toBe(false);
    expect(playStartsTrial({ ...outside, beingAdded: true })).toBe(false);
    expect(playStartsTrial({ ...outside, postedToday: true })).toBe(false);
  });
});

describe("isBeingAdded", () => {
  const post = { kind: "post", gameId: "g1", periodKey: "2026-12-24" } as PendingScore;
  it("is a post for this game that is still out", () => {
    expect(isBeingAdded(game, [post])).toBe(true);
    expect(isBeingAdded(game, [{ ...post, gameId: "g2" } as PendingScore])).toBe(false);
    expect(isBeingAdded(game, [{ ...post, kind: "clear" } as PendingScore])).toBe(false);
    expect(isBeingAdded(game, [])).toBe(false);
  });
});
