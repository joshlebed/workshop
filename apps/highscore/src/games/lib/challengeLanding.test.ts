import { describe, expect, it } from "vitest";
import {
  alsoFriendsWithLine,
  type ChallengePreviewLike,
  challengeAddAction,
  challengeDay,
  challengeGamePath,
  challengeHeadline,
  challengeJoinOutcome,
  challengeLandingKind,
  friendsStepCopy,
  oldLinkAddOutcome,
  oldLinkCopy,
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
});

describe("challengeDay / challengeGamePath", () => {
  it("opens the link's day while it is current, today after", () => {
    expect(challengeDay(preview(), "2026-12-09")).toBe("2026-12-08");
    expect(challengeDay(preview({ current: false }), "2026-12-20")).toBe("2026-12-20");
  });
  it("carries the challenge for everyone but the challenger", () => {
    expect(challengeGamePath(preview(), "2026-12-09")).toBe(
      "/games/g1?date=2026-12-08&challenge=tok123",
    );
    expect(challengeGamePath(preview({ viewer: { ...viewer, isSelf: true } }), "2026-12-09")).toBe(
      "/games/g1?date=2026-12-08",
    );
    expect(challengeGamePath(preview({ current: false }), "2026-12-20")).toBe(
      "/games/g1?date=2026-12-20&challenge=tok123",
    );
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
      note: null,
    });
  });
  it("says the tap sends a request past the limits, before the tap", () => {
    const action = challengeAddAction(preview({ instant: false }));
    expect(action).toMatchObject({ kind: "add", instant: false, label: "Send friend request" });
    expect(action.note).toContain("Sam gets a friend request");
  });
  it("shows Request sent when one is already out, whatever the limits", () => {
    for (const instant of [true, false]) {
      expect(
        challengeAddAction(preview({ instant, viewer: { ...viewer, requestPending: true } })),
      ).toEqual({
        kind: "sent",
        label: "Request sent",
        note: "You'll see each other's scores once Sam accepts.",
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
  it("keep today's steps before the switch", () => {
    expect(oldLinkAddOutcome(false, { status: "accepted", hasFriend: true })).toBe("picker");
    expect(oldLinkAddOutcome(false, { status: "pending", hasFriend: false })).toBe(
      "legacy-pending",
    );
  });
  it("never claim a friendship after the switch unless one formed", () => {
    expect(oldLinkAddOutcome(true, { status: "pending", hasFriend: false })).toBe("requested");
    // The invite accept answers `pending` with the inviter in `friend`.
    expect(oldLinkAddOutcome(true, { status: "pending", hasFriend: true })).toBe("requested");
    expect(oldLinkAddOutcome(true, { status: "accepted", hasFriend: true })).toBe("friends");
  });
  it("say what happens next", () => {
    expect(oldLinkCopy("Sam")).toEqual({
      note: "Adding sends Sam a friend request. You'll see each other's scores once they accept.",
      requested: {
        title: "Request sent",
        body: "You'll see each other's scores once Sam accepts.",
      },
      friends: {
        title: "You're friends with Sam",
        body: "You'll see each other's daily scores on the games you both play.",
      },
    });
    expect(oldLinkCopy(null).requested.body).toBe(
      "You'll see each other's scores once they accept.",
    );
  });
});
