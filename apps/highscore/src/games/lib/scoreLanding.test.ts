import type { MyGame } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import type { PendingScore } from "./pendingScores";
import {
  boardLandingOffset,
  endedLanding,
  homeLanding,
  landsOn,
  scoreLanding,
} from "./scoreLanding";

const day = "2026-12-14";
const post = (over: Partial<PendingScore> = {}) =>
  ({
    kind: "post",
    gameId: "a",
    title: "A",
    periodKey: day,
    scoreRaw: "7",
    viewer: { id: "me", displayName: "Jo" },
    timestamp: `${day}T12:00:00Z`,
    ...over,
  }) as PendingScore;
const game = (id: string) => ({ gameId: id, game: { url: `https://${id}.example` } }) as MyGame;
const home = (over = {}) => ({
  games: [game("b"), game("a")],
  viewDate: day,
  pending: [] as PendingScore[],
  fetching: false,
  ...over,
});

describe("endedLanding", () => {
  it("ends a landing the save has updated since, but not the next post's", () => {
    const held = scoreLanding(post(), 0);
    expect(endedLanding({ ...held, saved: true }, held)).toBeNull();
    const next = scoreLanding(post(), 0);
    expect(endedLanding(next, held)).toBe(next);
  });
});

describe("homeLanding", () => {
  it("shows the posted game once its row is there, and holds it until the board is current", () => {
    const write = post();
    const landing = scoreLanding(write, 0);
    const saved = { ...landing, saved: true };
    expect(homeLanding(landing, home())).toEqual({ gameId: null, done: false });
    expect(homeLanding(landing, home({ pending: [write] }))).toEqual({ gameId: "a", done: false });
    expect(homeLanding(saved, home({ fetching: true }))).toEqual({ gameId: "a", done: false });
    expect(homeLanding(saved, home())).toEqual({ gameId: "a", done: true });
  });

  it("waits for a game posted by its link to join the list", () => {
    const write = post({ gameId: null, url: "https://new.example" });
    const landing = scoreLanding(write, 0);
    const waiting = { gameId: null, done: false };
    expect(homeLanding(landing, home({ pending: [write] }))).toEqual(waiting);
    // The catalog can file the link under another address: the saved ID decides.
    const saved = { ...landing, gameId: "canonical", saved: true };
    expect(homeLanding(saved, home({ fetching: true }))).toEqual(waiting);
    expect(homeLanding(saved, home({ games: [game("b"), game("canonical")] }))).toEqual({
      gameId: "canonical",
      done: true,
    });
  });

  it("gives up when the game never arrives or another day is showing", () => {
    const saved = { ...scoreLanding(post({ gameId: "gone" }), 0), saved: true };
    expect(homeLanding(saved, home())).toEqual({ gameId: null, done: true });
    const write = post();
    expect(
      homeLanding(scoreLanding(write, 0), home({ viewDate: "2026-12-13", pending: [write] })),
    ).toEqual({ gameId: null, done: true });
  });
});

it("a moved score lands on the game it moved to", () => {
  const landing = scoreLanding(post({ gameId: "b", moveFrom: "a" }), 0);
  expect(landsOn(landing, "b")).toBe(true);
  expect(landsOn(landing, "a")).toBe(false);
});

describe("boardLandingOffset", () => {
  const board = { standingsTop: 40, rowTop: 60, rowHeight: 50, viewport: 300 };
  it("shows the standings from their top when my row fits with them", () => {
    expect(boardLandingOffset(board)).toBe(40);
  });
  it("goes down just far enough to show my whole row", () => {
    expect(boardLandingOffset({ ...board, rowTop: 700 })).toBe(450);
  });
  it("shows the start of a row taller than the screen", () => {
    expect(boardLandingOffset({ ...board, rowTop: 700, rowHeight: 900 })).toBe(700);
  });
});
