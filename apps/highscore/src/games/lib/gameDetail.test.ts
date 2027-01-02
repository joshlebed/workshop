import type { ChallengeLinkPreview } from "@workshop/shared/challengeLinks";
import type { Game } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import { challengeAddAction } from "./challengeLanding";
import {
  addMoreGamesButtonLabel,
  addMoreGamesSize,
  alsoPlayLine,
  boardHeaderLayout,
  boardPhase,
  catalogTeaser,
  challengeBannerText,
  challengeDay,
  challengeForGame,
  gameDetailHeaderButtons,
  pinnedAddState,
  pinnedChallengeScore,
} from "./gameDetail";

const person = (id: string, displayName: string | null) => ({
  id,
  displayName,
  avatarVersion: null,
});

function preview(over: Partial<ChallengeLinkPreview> = {}): ChallengeLinkPreview {
  return {
    token: "tok",
    challenger: { userId: "sam", displayName: "Sam", avatarVersion: null },
    game: { id: "g1", title: "Wordle" } as Game,
    periodKey: "2026-12-08",
    current: true,
    score: { value: 3, display: "3" },
    challengerPlayed: true,
    instant: true,
    viewer: { isSelf: false, isFriend: false, hasGame: false, requestPending: false },
    ...over,
  };
}

describe("alsoPlayLine", () => {
  it("is null when nobody is left off the board", () => {
    expect(alsoPlayLine([], new Set())).toBeNull();
    expect(alsoPlayLine([person("a", "Sam")], new Set(["a"]))).toBeNull();
  });

  it("names one or two, then counts the rest", () => {
    expect(alsoPlayLine([person("a", "Sam")], new Set())?.text).toBe("Also play: Sam");
    expect(alsoPlayLine([person("a", "Sam"), person("b", "Riley")], new Set())?.text).toBe(
      "Also play: Sam, Riley",
    );
    const five = ["Sam", "Riley", "Quinn", "Casey", "Alex"].map((n, i) => person(`${i}`, n));
    const line = alsoPlayLine(five, new Set());
    expect(line?.text).toBe("Also play: Sam, Riley +3");
    expect(line?.people).toEqual([
      { userId: "0", name: "Sam" },
      { userId: "1", name: "Riley" },
    ]);
    expect(line?.more).toBe(3);
  });

  it("leaves out people on the board and names the nameless", () => {
    expect(alsoPlayLine([person("a", "Sam"), person("b", " ")], new Set(["a"]))).toEqual({
      people: [{ userId: "b", name: "Someone" }],
      more: 0,
      text: "Also play: Someone",
    });
  });
});

describe("challengeForGame", () => {
  it("keeps a challenge for this game from someone else", () => {
    const p = preview();
    expect(challengeForGame(p, "g1", "me")).toBe(p);
  });

  it("ignores a missing preview, another game, and the challenger's own link", () => {
    expect(challengeForGame(null, "g1", "me")).toBeNull();
    expect(challengeForGame(preview(), "g2", "me")).toBeNull();
    expect(challengeForGame(preview(), "g1", "sam")).toBeNull();
    expect(
      challengeForGame(
        preview({
          viewer: { isSelf: true, isFriend: false, hasGame: true, requestPending: false },
        }),
        "g1",
        "me",
      ),
    ).toBeNull();
  });
});

describe("challengeBannerText", () => {
  const base = { date: "2026-12-08", today: "2026-12-08", viewerPosted: false };

  it("quotes the score to beat", () => {
    expect(challengeBannerText({ ...base, challenge: preview() })).toBe(
      "Sam challenged you. 3 to beat.",
    );
  });

  it("names the game when there is no score", () => {
    expect(challengeBannerText({ ...base, challenge: preview({ score: null }) })).toBe(
      "Sam challenged you to Wordle.",
    );
  });

  it("is gone once the viewer has posted, on another day, or with no challenge", () => {
    expect(challengeBannerText({ ...base, challenge: preview(), viewerPosted: true })).toBeNull();
    expect(challengeBannerText({ ...base, challenge: preview(), date: "2026-12-07" })).toBeNull();
    expect(challengeBannerText({ ...base, challenge: null })).toBeNull();
  });

  it("opens today with the no-score line for a day-ahead or day-old link (C5)", () => {
    // An older server still calls both current (UTC today ±1); the viewer is on the 8th.
    const ahead = preview({ periodKey: "2026-12-09" });
    expect(challengeDay(ahead, "2026-12-08")).toBe("2026-12-08");
    expect(challengeBannerText({ ...base, challenge: ahead })).toBe(
      "Sam challenged you to Wordle.",
    );
    const behind = preview({ periodKey: "2026-12-07" });
    expect(challengeDay(behind, "2026-12-08")).toBe("2026-12-08");
    expect(challengeBannerText({ ...base, challenge: behind })).toBe(
      "Sam challenged you to Wordle.",
    );
  });

  it("follows today for a link whose day is over", () => {
    const old = preview({ periodKey: "2026-11-01", current: false, score: null });
    expect(challengeDay(old, "2026-12-08")).toBe("2026-12-08");
    expect(challengeBannerText({ ...base, challenge: old })).toBe("Sam challenged you to Wordle.");
  });
});

describe("pinnedChallengeScore", () => {
  const base = { date: "2026-12-08", today: "2026-12-08", challengerOnBoard: false };

  it("pins the challenger's score for a non-friend on the link's day", () => {
    expect(pinnedChallengeScore({ ...base, challenge: preview() })).toEqual({
      userId: "sam",
      name: "Sam",
      avatarVersion: null,
      display: "3",
      addLabel: "Add Sam",
    });
  });

  it("says what Add will do once the link only sends requests, as the /c landing does", () => {
    const pastLimits = preview({ instant: false });
    expect(pinnedChallengeScore({ ...base, challenge: pastLimits })?.addLabel).toBe(
      "Send friend request",
    );
    expect(challengeAddAction(pastLimits).label).toBe("Send friend request");
  });

  it("pins nothing for a friend, without a score, off the day, or once on the board", () => {
    const friend = preview({
      viewer: { isSelf: false, isFriend: true, hasGame: true, requestPending: false },
    });
    expect(pinnedChallengeScore({ ...base, challenge: friend })).toBeNull();
    expect(pinnedChallengeScore({ ...base, challenge: preview({ score: null }) })).toBeNull();
    expect(pinnedChallengeScore({ ...base, challenge: preview(), date: "2026-12-07" })).toBeNull();
    expect(
      pinnedChallengeScore({ ...base, challenge: preview(), challengerOnBoard: true }),
    ).toBeNull();
  });
});

describe("pinnedChallengeScore, by the viewer's day and relationship", () => {
  it("pins nothing once the link's day is not the viewer's today (C5)", () => {
    const base = { date: "2026-12-08", challengerOnBoard: false };
    // Day-old for the viewer, though an older server still calls it current.
    expect(pinnedChallengeScore({ ...base, today: "2026-12-09", challenge: preview() })).toBeNull();
    // Day-ahead: the board shows today, never the link's day.
    expect(
      pinnedChallengeScore({
        ...base,
        today: "2026-12-08",
        challenge: preview({ periodKey: "2026-12-09" }),
      }),
    ).toBeNull();
  });

  it("pins nothing when the read did not know the viewer (C1)", () => {
    expect(
      pinnedChallengeScore({
        date: "2026-12-08",
        today: "2026-12-08",
        challengerOnBoard: false,
        challenge: preview({ viewer: undefined }),
      }),
    ).toBeNull();
  });
});

describe("pinnedAddState", () => {
  it("starts from the viewer's state and follows a join", () => {
    expect(pinnedAddState(preview(), null)).toBe("add");
    expect(
      pinnedAddState(
        preview({
          viewer: { isSelf: false, isFriend: false, hasGame: false, requestPending: true },
        }),
        null,
      ),
    ).toBe("pending");
    expect(pinnedAddState(preview(), "pending")).toBe("pending");
    expect(pinnedAddState(preview(), "accepted")).toBe("accepted");
  });
});

describe("addMoreGamesSize", () => {
  it("fills the empty home, is large under three games, then one row", () => {
    expect(addMoreGamesSize(0)).toBe("hero");
    expect(addMoreGamesSize(1)).toBe("large");
    expect(addMoreGamesSize(2)).toBe("large");
    expect(addMoreGamesSize(3)).toBe("row");
    expect(addMoreGamesSize(6)).toBe("row");
  });
});

describe("catalogTeaser", () => {
  const row = (
    id: string,
    playerCount: number,
    inMyGames = false,
    iconUrl: string | null = "x",
  ) => ({
    game: { id, title: id, iconUrl },
    playerCount,
    inMyGames,
  });

  it("keeps unowned games with an icon, most played first, up to the limit", () => {
    const games = [
      row("a", 1),
      row("b", 9),
      row("c", 5, true),
      row("d", 7, false, null),
      row("e", 3),
    ];
    expect(catalogTeaser(games, new Set(["e"]), 4).map((g) => g.id)).toEqual(["b", "a"]);
    expect(catalogTeaser(games, new Set(), 1).map((g) => g.id)).toEqual(["b"]);
  });
});

describe("addMoreGamesButtonLabel", () => {
  it("is the card's only words: Add some games when empty, Add more games after", () => {
    expect(addMoreGamesButtonLabel("hero")).toBe("Add some games");
    expect(addMoreGamesButtonLabel("large")).toBe("Add more games");
  });
});

describe("gameDetailHeaderButtons", () => {
  it("makes outlined Play the only header action outside My Games", () => {
    const unadded = { play: "outlined", dayPicker: false, poke: false, manage: false };
    expect(gameDetailHeaderButtons({ inLibrary: false, isToday: true })).toEqual(unadded);
    expect(gameDetailHeaderButtons({ inLibrary: false, isToday: false })).toEqual(unadded);
  });

  it("shows the poke button on the current day only, and never a Copy", () => {
    const expected = { play: "stacked", dayPicker: true, poke: true, manage: true };
    expect(gameDetailHeaderButtons({ inLibrary: true, isToday: true })).toEqual(expected);
    expect(gameDetailHeaderButtons({ inLibrary: true, isToday: false })).toEqual({
      ...expected,
      poke: false,
    });
  });
});

describe("boardPhase", () => {
  const games = { isPending: false, isError: false, hasData: true };
  const detail = { loading: false, failed: false };
  const phase = (over: Partial<Parameters<typeof boardPhase>[0]> = {}) =>
    boardPhase({ games, detail, hasGame: false, ...over });

  it("waits for My Games even when the game is known, as after midnight", () => {
    const pending = { isPending: true, isError: false, hasData: false };
    expect(phase({ games: pending, hasGame: true })).toBe("loading");
    expect(phase({ games: pending })).toBe("loading");
  });

  it("keeps the board through a failed refetch, and fails only with nothing to show", () => {
    expect(phase({ games: { ...games, isError: true }, hasGame: true })).toBe("ready");
    expect(phase({ games: { isPending: false, isError: true, hasData: false } })).toBe(
      "games-error",
    );
  });

  it("asks the game's own read about a game outside My Games", () => {
    expect(phase({ detail: { loading: true, failed: false } })).toBe("loading");
    expect(phase({ detail: { loading: false, failed: true } })).toBe("detail-error");
    expect(phase()).toBe("not-found");
    expect(phase({ hasGame: true })).toBe("ready");
  });
});

describe("boardHeaderLayout", () => {
  const today = gameDetailHeaderButtons({ inLibrary: true, isToday: true });
  const layout = (over: Partial<Parameters<typeof boardHeaderLayout>[0]> = {}) =>
    boardHeaderLayout({
      title: "Wordle",
      buttons: today,
      wide: false,
      available: 390,
      fontScale: 1,
      ...over,
    });

  it("puts the day under the title on a phone, and in the sidebar when wide", () => {
    expect(layout()).toEqual({ phonePicker: true, split: false, tight: false });
    expect(layout({ wide: true, available: 1280 }).phonePicker).toBe(false);
  });

  it("gives the title its own line on a small phone or with large text", () => {
    expect(layout({ available: 374 }).split).toBe(true);
    expect(layout({ available: 375 }).split).toBe(false);
    expect(layout({ fontScale: 1.3 }).split).toBe(true);
  });

  it("splits for a long name, then only tightens it once there is room", () => {
    for (const title of ["A name that goes on", "Worldlegeography"]) {
      expect(layout({ title, available: 401 })).toMatchObject({ split: true, tight: false });
      expect(layout({ title, available: 402 })).toMatchObject({ split: false, tight: true });
      expect(layout({ title, available: 430 })).toMatchObject({ split: false, tight: false });
    }
  });

  it("leaves a long name alone without Challenge beside it", () => {
    const past = gameDetailHeaderButtons({ inLibrary: true, isToday: false });
    expect(layout({ title: "Worldlegeography", buttons: past })).toMatchObject({
      split: false,
      tight: false,
    });
  });

  it("has no day control outside My Games", () => {
    const outside = gameDetailHeaderButtons({ inLibrary: false, isToday: true });
    expect(layout({ buttons: outside, available: 340 })).toEqual({
      phonePicker: false,
      split: false,
      tight: false,
    });
  });
});
