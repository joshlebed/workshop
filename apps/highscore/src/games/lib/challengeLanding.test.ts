import { describe, expect, it } from "vitest";
import {
  alsoFriendsWithLine,
  type ChallengePreviewLike,
  challengeAddAction,
  challengeDay,
  challengeForToday,
  challengeGamePath,
  challengeHeadline,
  challengeIsCurrent,
  challengeJoinOutcome,
  challengeLandingKind,
  challengeStashSpent,
  currentChallengeLanding,
  decidedChallengeLanding,
  friendsStepCopy,
  friendsStepState,
  oldLinkDestination,
  oldLinksSendRequests,
  profileSummaryLine,
  signInContextLine,
} from "./challengeLanding";

const viewer = { isSelf: false, isFriend: false, requestPending: false };

function preview(over: Partial<ChallengePreviewLike> = {}): ChallengePreviewLike {
  return {
    token: "tok123",
    challenger: { userId: "u1", displayName: "Sam" },
    game: { id: "g1", title: "Wordle" },
    periodKey: "2026-12-08",
    current: true,
    score: { display: "3/6" },
    instant: true,
    viewer,
    ...over,
  };
}

describe("challengeLandingKind", () => {
  it("is the public preview with no account", () => {
    expect(challengeLandingKind(preview({ viewer: undefined }), false)).toBe("preview");
    // A signed-out read never carries a viewer, but a stale one must not leak a landing.
    expect(challengeLandingKind(preview(), false)).toBe("preview");
  });
  it("goes straight to the game for a friend or the challenger", () => {
    expect(challengeLandingKind(preview({ viewer: { ...viewer, isFriend: true } }), true)).toBe(
      "game",
    );
    expect(challengeLandingKind(preview({ viewer: { ...viewer, isSelf: true } }), true)).toBe(
      "game",
    );
  });
  it("is the landing for an account that is not a friend", () => {
    expect(challengeLandingKind(preview(), true)).toBe("landing");
    expect(
      challengeLandingKind(preview({ viewer: { ...viewer, requestPending: true } }), true),
    ).toBe("landing");
  });
  it("never shows a signed-in viewer the signed-out preview (C1)", () => {
    // An expired session read the link anonymously: no `viewer` in the answer.
    expect(challengeLandingKind(preview({ viewer: undefined }), true)).toBe("no-viewer");
  });
});

describe("challengeStashSpent", () => {
  it("uses the stash only once a signed-in landing is decided, or the link is dead (C1)", () => {
    expect(challengeStashSpent("game", false)).toBe(true);
    expect(challengeStashSpent("landing", false)).toBe(true);
    expect(challengeStashSpent(null, true)).toBe(true);
    expect(challengeStashSpent("no-viewer", false)).toBe(false);
    expect(challengeStashSpent("preview", false)).toBe(false);
    expect(challengeStashSpent(null, false)).toBe(false);
  });
});

describe("currentChallengeLanding (C2)", () => {
  it("keeps the decided stranger landing when a later read says they are friends", () => {
    const first = currentChallengeLanding(null, preview(), true);
    expect(first?.kind).toBe("landing");
    const decided = decidedChallengeLanding(first);
    expect(decided).toEqual({ kind: "landing", preview: preview() });
    // Tab focus after an instant Add: the read now says isFriend.
    const refetched = preview({ viewer: { ...viewer, isFriend: true } });
    expect(currentChallengeLanding(null, refetched, true)?.kind).toBe("game");
    expect(currentChallengeLanding(decided, refetched, true)).toEqual({
      kind: "landing",
      preview: preview(),
    });
    // Even while the refetch is out (no data) or failed.
    expect(currentChallengeLanding(decided, undefined, true)?.kind).toBe("landing");
  });
  it("freezes only a signed-in decision, never the preview or a read without the viewer", () => {
    expect(decidedChallengeLanding(currentChallengeLanding(null, preview(), false))).toBeNull();
    expect(
      decidedChallengeLanding(currentChallengeLanding(null, preview({ viewer: undefined }), true)),
    ).toBeNull();
    expect(decidedChallengeLanding(null)).toBeNull();
    const decided = decidedChallengeLanding(currentChallengeLanding(null, preview(), true));
    // Signed out again: not frozen.
    expect(currentChallengeLanding(decided, preview({ viewer: undefined }), false)?.kind).toBe(
      "preview",
    );
  });
});

describe("challengeDay / challengeGamePath", () => {
  it("opens the link's day while it is the viewer's today, today otherwise", () => {
    expect(challengeDay(preview(), "2026-12-08")).toBe("2026-12-08");
    expect(challengeDay(preview({ current: false }), "2026-12-20")).toBe("2026-12-20");
  });
  it("opens today for a day-ahead or day-old link an older server still calls current (C5)", () => {
    // The challenger is past midnight; the viewer is still on the 8th.
    expect(challengeDay(preview({ periodKey: "2026-12-09" }), "2026-12-08")).toBe("2026-12-08");
    // A day old for the viewer.
    expect(challengeDay(preview(), "2026-12-09")).toBe("2026-12-09");
    expect(challengeIsCurrent(preview({ periodKey: "2026-12-09" }), "2026-12-08")).toBe(false);
    expect(challengeIsCurrent(preview(), "2026-12-08")).toBe(true);
    expect(challengeIsCurrent(preview({ current: false }), "2026-12-08")).toBe(false);
  });
  it("carries the challenge for everyone but the challenger", () => {
    expect(challengeGamePath(preview(), "2026-12-08")).toBe(
      "/games/g1?date=2026-12-08&challenge=tok123",
    );
    expect(challengeGamePath(preview({ viewer: { ...viewer, isSelf: true } }), "2026-12-08")).toBe(
      "/games/g1?date=2026-12-08",
    );
    expect(challengeGamePath(preview({ current: false }), "2026-12-20")).toBe(
      "/games/g1?date=2026-12-20&challenge=tok123",
    );
    expect(challengeGamePath(preview({ periodKey: "2026-12-09" }), "2026-12-08")).toBe(
      "/games/g1?date=2026-12-08&challenge=tok123",
    );
  });
  it("drops the score once the day is not the viewer's (C5)", () => {
    expect(challengeForToday(preview(), "2026-12-08")).toEqual(preview());
    const ahead = challengeForToday(preview({ periodKey: "2026-12-09" }), "2026-12-08");
    expect(ahead.current).toBe(false);
    expect(ahead.score).toBeNull();
    expect(challengeHeadline(ahead)).toEqual({
      title: "Sam wants you to play Wordle",
      scoreLine: null,
    });
  });
});

describe("friendsStepState (C6)", () => {
  const since = 1_000;
  it("waits while the only read is from before the friendship formed", () => {
    // The cached mutuals list predates the join: empty, but not to be trusted.
    expect(
      friendsStepState({
        people: [],
        dataUpdatedAt: 500,
        isError: false,
        errorUpdatedAt: 0,
        since,
      }),
    ).toBe("loading");
    expect(
      friendsStepState({
        people: ["a"],
        dataUpdatedAt: 500,
        isError: false,
        errorUpdatedAt: 0,
        since,
      }),
    ).toBe("loading");
    expect(
      friendsStepState({
        people: null,
        dataUpdatedAt: 0,
        isError: true,
        errorUpdatedAt: 500,
        since,
      }),
    ).toBe("loading");
    expect(
      friendsStepState({
        people: null,
        dataUpdatedAt: 0,
        isError: false,
        errorUpdatedAt: 0,
        since,
      }),
    ).toBe("loading");
  });
  it("decides on a read made after it: list, or skip when nobody or failed", () => {
    expect(
      friendsStepState({
        people: ["a"],
        dataUpdatedAt: 1_200,
        isError: false,
        errorUpdatedAt: 0,
        since,
      }),
    ).toBe("show");
    expect(
      friendsStepState({
        people: [],
        dataUpdatedAt: 1_200,
        isError: false,
        errorUpdatedAt: 0,
        since,
      }),
    ).toBe("skip");
    expect(
      friendsStepState({
        people: [],
        dataUpdatedAt: 500,
        isError: true,
        errorUpdatedAt: 1_200,
        since,
      }),
    ).toBe("skip");
  });
});

describe("challengeHeadline", () => {
  it("names the score to beat when there is one", () => {
    expect(challengeHeadline(preview())).toEqual({
      title: "Sam challenged you to Wordle",
      scoreLine: "3/6 to beat",
    });
  });
  it("asks them to play when there is no score", () => {
    expect(challengeHeadline(preview({ score: null }))).toEqual({
      title: "Sam wants you to play Wordle",
      scoreLine: null,
    });
  });
  it("falls back to Someone", () => {
    expect(
      challengeHeadline(preview({ challenger: { userId: "u1", displayName: "  " } })).title,
    ).toBe("Someone challenged you to Wordle");
  });
  it("keeps the sign-in context line to who and what", () => {
    expect(signInContextLine(preview())).toBe("Sam challenged you to Wordle");
  });
});

describe("challengeAddAction", () => {
  it("adds at once inside the limits", () => {
    expect(challengeAddAction(preview())).toEqual({
      kind: "add",
      instant: true,
      label: "Add Sam",
    });
  });
  it("says the tap sends a request past the limits, in the button alone", () => {
    expect(challengeAddAction(preview({ instant: false }))).toEqual({
      kind: "add",
      instant: false,
      label: "Send friend request",
    });
  });
  it("shows Request sent when one is already out, whatever the limits", () => {
    for (const instant of [true, false]) {
      expect(
        challengeAddAction(preview({ instant, viewer: { ...viewer, requestPending: true } })),
      ).toEqual({
        kind: "sent",
        label: "Request sent",
      });
    }
  });
  it("reads the join answer honestly", () => {
    expect(challengeJoinOutcome("accepted")).toBe("friends");
    expect(challengeJoinOutcome("pending")).toBe("requested");
  });
});

describe("profileSummaryLine", () => {
  const f = (displayName: string | null) => ({ displayName });
  it("counts games and names friends in common", () => {
    expect(profileSummaryLine({ games: [1, 2, 3], mutualFriends: [] })).toBe("Plays 3 games");
    expect(profileSummaryLine({ games: [1], mutualFriends: [f("Riley")] })).toBe(
      "Plays 1 game · Friends with Riley",
    );
    expect(profileSummaryLine({ games: [], mutualFriends: [f("Riley"), f("Quinn")] })).toBe(
      "Friends with Riley and Quinn",
    );
    expect(
      profileSummaryLine({ games: null, mutualFriends: [f("Riley"), f(null), f("Quinn")] }),
    ).toBe("Friends with Riley and 2 others you know");
  });
  it("is null with nothing to say", () => {
    expect(profileSummaryLine({ games: [], mutualFriends: [] })).toBeNull();
  });
});

describe("friendsStepCopy", () => {
  it("names the new friend and invites the rest without naming them", () => {
    expect(friendsStepCopy("Ava")).toEqual({
      title: "You're friends with Ava",
      line: "Some more people you might know",
    });
    expect(friendsStepCopy("  ").title).toBe("You're friends with your friend");
  });
});

describe("alsoFriendsWithLine", () => {
  const p = (...names: string[]) => ({
    mutualFriends: [
      { userId: "new", displayName: "New" },
      ...names.map((n, i) => ({ userId: `u${i}`, displayName: n })),
    ],
  });
  it("names the viewer's other friends only", () => {
    expect(alsoFriendsWithLine(p(), "new")).toBeNull();
    expect(alsoFriendsWithLine(p("A"), "new")).toBe("Also friends with A");
    expect(alsoFriendsWithLine(p("A", "B"), "new")).toBe("Also friends with A and B");
    expect(alsoFriendsWithLine(p("A", "B", "C", "D"), "new")).toBe(
      "Also friends with A, B and 2 more",
    );
  });
});

describe("old links", () => {
  it("send requests only once POKES_V2_PUBLIC is on", () => {
    expect(oldLinksSendRequests(false)).toBe(false);
    expect(oldLinksSendRequests(true)).toBe(true);
  });
  it("keep today's flow, step for step, before the switch", () => {
    expect(oldLinkDestination(false, { isSelf: false })).toBe("flow");
    expect(oldLinkDestination(false, { isSelf: true })).toBe("flow");
  });
  it("open the sender's profile after it, except your own link", () => {
    expect(oldLinkDestination(true, { isSelf: false })).toBe("profile");
    expect(oldLinkDestination(true, { isSelf: true })).toBe("own");
  });
});
