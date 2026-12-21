import type { HeadToHeadDay, HeadToHeadGame, HeadToHeadOutcome } from "@workshop/shared/friends";
import { describe, expect, it } from "vitest";
import {
  currentStreak,
  emptyHeading,
  friendsSinceLabel,
  gameAverages,
  mutualFriendsLabel,
  profileRecord,
  recentForm,
  shortDate,
  shortName,
  stepSegments,
  streakLabel,
  totals,
  winPercent,
  winsSeries,
} from "./headToHead";

function day(periodKey: string, outcome: HeadToHeadOutcome): HeadToHeadDay {
  return { periodKey, outcome, viewerScore: 1, friendScore: 1 };
}

function game(id: string, days: HeadToHeadDay[], plays = days.length): HeadToHeadGame {
  return {
    game: {
      id,
      url: `https://${id}.example`,
      normalizedUrl: `${id}.example`,
      title: id,
      iconUrl: null,
      gameKey: null,
      scoreDirection: "desc",
      scoreSpec: null,
      summarySpec: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    viewer: { plays, averageScore: null },
    friend: { plays: plays + 1, averageScore: null },
    sharedDays: days.length,
    wins: days.filter((d) => d.outcome === "win").length,
    losses: days.filter((d) => d.outcome === "loss").length,
    ties: days.filter((d) => d.outcome === "tie").length,
    days,
  };
}

describe("gameAverages", () => {
  it("marks the better displayed average in either direction", () => {
    const row = game("a", []);
    row.viewer.averageScore = 4.25;
    row.friend.averageScore = 5;
    expect(gameAverages(row)).toEqual({ viewer: "4.3", friend: "5", best: "friend" });
    row.game.scoreDirection = "asc";
    expect(gameAverages(row).best).toBe("viewer");
  });

  it("leaves missing averages and visible ties unmarked", () => {
    const row = game("a", []);
    row.viewer.averageScore = 4;
    expect(gameAverages(row)).toEqual({ viewer: "4", friend: null, best: null });
    row.friend.averageScore = 4.02;
    expect(gameAverages(row).best).toBeNull();
    row.game.scoreUnit = "seconds";
    row.viewer.averageScore = 72.3;
    row.friend.averageScore = 72.48;
    expect(gameAverages(row)).toEqual({ viewer: "1:12", friend: "1:12", best: null });
  });
});

describe("totals", () => {
  it("sums the records across games", () => {
    const t = totals([
      game("a", [day("2026-06-01", "win"), day("2026-06-02", "win"), day("2026-06-03", "loss")]),
      game("b", [day("2026-06-01", "loss")]),
      game("c", [day("2026-06-01", "tie")]),
      game("d", [day("2026-06-01", "none")]),
    ]);
    expect(t).toEqual({ wins: 2, losses: 2, ties: 1, sharedDays: 6 });
  });
});

describe("copy", () => {
  it("is a percent of decided days", () => {
    expect(winPercent({ wins: 2, losses: 1, ties: 1 })).toBe(50);
    expect(winPercent({ wins: 0, losses: 0, ties: 0 })).toBeNull();
  });

  it("uses a first name in labels", () => {
    expect(shortName("Francisco Silveira Azar")).toBe("Francisco");
    expect(shortName("  Alex ")).toBe("Alex");
    expect(shortName(null)).toBe("Them");
  });

  it("words the empty state for the range", () => {
    expect(emptyHeading("7")).toBe("No games in common in the last 7 days");
    expect(emptyHeading("30")).toBe("No games in common in the last 30 days");
    expect(emptyHeading("all")).toBe("No games in common yet");
  });

  it("dates a friendship and names a few mutual friends", () => {
    const now = new Date("2026-11-18T12:00:00");
    expect(friendsSinceLabel("2026-11-04T12:00:00", now)).toBe("Friends since Nov 4");
    expect(friendsSinceLabel("2025-03-09T12:00:00", now)).toBe("Friends since Mar 9, 2025");
    expect(friendsSinceLabel("nope", now)).toBe("Friends");
    expect(mutualFriendsLabel([])).toBeNull();
    expect(mutualFriendsLabel(["Sam"])).toBe("Mutual friend: Sam");
    expect(mutualFriendsLabel(["Sam", "Riley"])).toBe("Mutual friends: Sam, Riley");
    expect(mutualFriendsLabel(["a", "b", "c", "d"])).toBe("4 mutual friends");
  });
});

describe("streaks and form", () => {
  const days = [
    day("2026-06-01", "loss"),
    day("2026-06-02", "win"),
    day("2026-06-03", "none"),
    day("2026-06-04", "win"),
  ];

  it("skips undecided days instead of breaking the run", () => {
    expect(currentStreak(days)).toEqual({ outcome: "win", length: 2 });
    expect(currentStreak([day("2026-06-01", "none")])).toBeNull();
  });

  it("only speaks up for a run of two or more", () => {
    expect(streakLabel(days, "Alex")).toBe("You've won the last 2");
    expect(streakLabel([day("2026-06-01", "loss")], "Alex")).toBeNull();
    expect(streakLabel([day("2026-06-01", "loss"), day("2026-06-02", "loss")], "Alex")).toBe(
      "Alex won the last 2",
    );
    expect(streakLabel([day("2026-06-01", "tie"), day("2026-06-02", "tie")], "Alex")).toBe(
      "2 ties in a row",
    );
  });

  it("keeps the newest days, oldest first", () => {
    expect(recentForm(days, 2).map((d) => d.periodKey)).toEqual(["2026-06-03", "2026-06-04"]);
    expect(recentForm(days, 10)).toHaveLength(4);
  });
});

describe("winsSeries", () => {
  const games = [
    game("a", [day("2026-06-01", "win"), day("2026-06-02", "loss"), day("2026-06-04", "win")]),
    game("b", [day("2026-06-01", "win"), day("2026-06-02", "tie"), day("2026-06-04", "loss")]),
  ];

  it("keeps two running totals that end on the score, one equal slot per day", () => {
    expect(winsSeries(games, 40)).toEqual([
      { periodKey: "2026-06-01", x: 0, viewer: 2, friend: 0 },
      { periodKey: "2026-06-02", x: 0.25, viewer: 2, friend: 1 },
      { periodKey: "2026-06-04", x: 0.75, viewer: 3, friend: 2 },
    ]);
    expect(winsSeries([], 40)).toEqual([]);
  });

  it("thins to the cap and still ends on the last day", () => {
    const thinned = winsSeries(games, 2);
    expect(thinned.map((p) => p.periodKey)).toEqual(["2026-06-02", "2026-06-04"]);
    expect(thinned[1]).toMatchObject({ viewer: 3, friend: 2 });
  });

  it("turns a total into flat runs and rises, starting from zero", () => {
    const points = winsSeries(games, 40);
    expect(stepSegments(points, "viewer")).toEqual([
      { kind: "rise", x: 0, y0: 0, y1: 2 },
      { kind: "run", x0: 0, x1: 0.75, y: 2 },
      { kind: "rise", x: 0.75, y0: 2, y1: 3 },
      { kind: "run", x0: 0.75, x1: 1, y: 3 },
    ]);
    expect(stepSegments(points, "friend")).toEqual([
      { kind: "run", x0: 0, x1: 0.25, y: 0 },
      { kind: "rise", x: 0.25, y0: 0, y1: 1 },
      { kind: "run", x0: 0.25, x1: 0.75, y: 1 },
      { kind: "rise", x: 0.75, y0: 1, y1: 2 },
      { kind: "run", x0: 0.75, x1: 1, y: 2 },
    ]);
  });
});

describe("shortDate", () => {
  it("formats a period key without shifting the day", () => {
    expect(shortDate("2026-06-30")).toBe("Jun 30");
    expect(shortDate("nope")).toBe("nope");
  });
});

describe("profileRecord", () => {
  it("hides the panel while loading or when the last 30 days are empty", () => {
    expect(profileRecord(undefined)).toBeNull();
    expect(profileRecord([])).toBeNull();
  });

  it("hides games played on different days and days with no result to compare", () => {
    expect(profileRecord([game("a", [], 2)])).toBeNull();
    expect(profileRecord([game("b", [day("2026-06-01", "none")])])).toBeNull();
  });

  it.each(["win", "loss", "tie"] as const)("shows a single %s", (outcome) => {
    const games = [game("a", [], 2), game("b", [day("2026-06-01", outcome)])];
    expect(profileRecord(games)).toEqual(totals(games));
  });
});
