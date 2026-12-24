import { GLOBAL_BEST_MIN_PLAYERS, type GlobalBest } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import { globalBestTerms, globalBestView } from "./globalBest";

const today = "2026-12-24";
const best = (over: Partial<GlobalBest> = {}): GlobalBest => ({
  scoreValue: 900,
  sharing: true,
  scoreShared: true,
  ...over,
});
const view = (over: Partial<Parameters<typeof globalBestView>[0]> = {}) =>
  globalBestView({
    best: best(),
    game: { scoreDirection: "desc", scoreUnit: null },
    mine: undefined,
    saving: false,
    hidden: false,
    date: today,
    today,
    ...over,
  });
const mine = (scoreValue: number | null, scoreSource?: "parsed" | "picked") => ({
  scoreValue,
  ...(scoreSource ? { scoreSource } : {}),
});

describe("globalBestView", () => {
  it("names the day the board is on", () => {
    expect(view().label).toBe("Today's global best");
    expect(view({ date: "2026-12-23" }).label).toBe("Global best · Yesterday");
  });

  it("keeps the number and the comparison back while spoilers are hidden", () => {
    expect(view({ hidden: true })).toMatchObject({
      value: null,
      matched: false,
      hidden: true,
      action: null,
      caption: "Post your score to see it",
    });
  });

  it("says why there is no number, even before the viewer posts", () => {
    const none = best({ scoreValue: null });
    expect(view({ best: none, hidden: true })).toMatchObject({
      value: null,
      hidden: false,
      caption: `Needs scores from ${GLOBAL_BEST_MIN_PLAYERS} players who opted in`,
    });
    expect(view({ best: none, date: "2026-12-20" }).caption).toBe("Not enough players opted in");
  });

  it("marks a match, whether or not the viewer's own score is counted", () => {
    for (const scoreShared of [true, false]) {
      expect(view({ best: best({ scoreShared }), mine: mine(900) })).toMatchObject({
        value: "900",
        matched: true,
        caption: "You matched it",
      });
    }
  });

  it("does not mark or compare a score that is still saving", () => {
    expect(view({ mine: mine(900), saving: true }).matched).toBe(false);
    expect(view({ mine: mine(950), saving: true }).caption).toBe("From players who opted in");
  });

  it("does not mark a lower score, or a result without one", () => {
    for (const score of [899, 0, null]) {
      expect(view({ mine: mine(score) })).toMatchObject({ matched: false, value: "900" });
    }
  });

  it("follows the game's direction and formats times like the rows", () => {
    const time = { scoreDirection: "asc", scoreUnit: "seconds" } as const;
    const uncounted = best({ scoreValue: 83, scoreShared: false });
    expect(view({ game: time, best: uncounted, mine: mine(90) })).toMatchObject({
      value: "1:23",
      caption: "From players who opted in",
    });
    expect(view({ game: time, best: uncounted, mine: mine(60) }).caption).toBe(
      "Your score beats it but isn't counted",
    );
  });

  it("explains a better score that isn't counted instead of calling it the best", () => {
    expect(view({ best: best({ scoreShared: false }), mine: mine(950) })).toMatchObject({
      matched: false,
      caption: "Your score beats it but isn't counted",
      action: "Count this one",
    });
    expect(view({ mine: mine(950, "picked") })).toMatchObject({
      matched: false,
      caption: "Your score beats it, but scores you pick yourself aren't counted",
    });
  });

  it("links to the choice in the words that fit it", () => {
    const out = best({ sharing: false, scoreShared: false });
    expect(view({ best: out, mine: mine(1) }).action).toBe("Count mine");
    expect(view({ mine: mine(1) }).action).toBe("You're in");
  });
});

describe("globalBestTerms", () => {
  it("says before opting in what counts, what shows, and that it can be undone", () => {
    const text = globalBestTerms(false, "score").join(" ");
    expect(text).toContain("This score and every one you post from now on will count");
    expect(text).toContain("Older scores won't");
    expect(text).toContain("never your name, photo, note or result text");
    expect(text).toContain("Friends who can see your score may recognize it");
    expect(text).toContain("self-reported");
    expect(text).toContain("Stop at any time");
    expect(globalBestTerms(false, "future").join(" ")).not.toContain("This score");
  });
});
