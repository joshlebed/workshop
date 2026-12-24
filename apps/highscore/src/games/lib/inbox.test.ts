import type { InboxItem, InboxNudgeItem } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  badgeLabel,
  friendCountLabel,
  inboxButtonLabel,
  inboxCopy,
  inboxCopyText,
  inboxKindIcon,
  inboxRowLabel,
  inboxRowTarget,
  knownInboxItems,
  profileButtonLabel,
} from "./inbox";

const sam = { id: "u-sam", displayName: "Sam", avatarVersion: null };
const game = { id: "g-1", title: "Wordle", iconUrl: null };

function nudge(over: Partial<InboxNudgeItem> = {}): InboxNudgeItem {
  return {
    id: "n-1",
    at: "2026-12-08T10:00:00.000Z",
    user: sam,
    kind: "poke",
    game,
    periodKey: "2026-12-08",
    ...over,
  };
}

const accepted: InboxItem = {
  id: "f-1",
  at: "2026-12-07T10:00:00.000Z",
  user: sam,
  kind: "friend_accepted",
};
const joined: InboxItem = {
  id: "j-1",
  at: "2026-12-06T10:00:00.000Z",
  user: { ...sam, displayName: null },
  kind: "link_joined",
  game,
  periodKey: "2026-12-05",
};

describe("inbox copy", () => {
  it("says each kind the way the spec words it", () => {
    expect(inboxCopyText(nudge())).toBe("Sam poked you in Wordle");
    expect(inboxCopyText(nudge({ kind: "challenge" }))).toBe("Sam challenged you to Wordle");
    expect(inboxCopyText(accepted)).toBe("Sam accepted your friend request");
    expect(inboxCopyText(joined)).toBe("A friend joined through your Wordle challenge");
  });

  it("emphasises the name and the game only", () => {
    const strong = inboxCopy(nudge({ kind: "challenge" }))
      .filter((r) => r.strong)
      .map((r) => r.text);
    expect(strong).toEqual(["Sam", "Wordle"]);
  });

  it("falls back to A friend for a blank name", () => {
    expect(inboxCopyText(nudge({ user: { ...sam, displayName: "   " } }))).toBe(
      "A friend poked you in Wordle",
    );
  });

  it("gives each kind its own icon and no label", () => {
    expect(inboxKindIcon("poke")).toBe("poke");
    expect(inboxKindIcon("challenge")).toBe("zap");
    expect(inboxKindIcon("friend_accepted")).toBe("user");
    expect(inboxKindIcon("link_joined")).toBe("link");
  });

  it("labels a row with its headline and how long ago", () => {
    expect(inboxRowLabel(nudge({ kind: "challenge" }), "6m ago")).toBe(
      "Sam challenged you to Wordle, 6m ago",
    );
  });
});

describe("targets", () => {
  it("opens a reply on its original game, day and score owner", () => {
    const reply: InboxItem = { ...nudge(), kind: "score_reply", ownerId: "maya" };
    expect(knownInboxItems([reply, { ...reply, ownerId: undefined }])).toEqual([reply]);
    expect(inboxCopyText(reply)).toBe("Sam replied in a Wordle thread you joined");
    expect(inboxKindIcon(reply.kind)).toBe("message");
    expect(inboxRowTarget(reply, "2026-12-09")).toEqual({
      kind: "game",
      gameId: "g-1",
      periodKey: "2026-12-08",
      ownerId: "maya",
    });
  });

  it("opens the game's day for a nudge, the person otherwise", () => {
    expect(inboxRowTarget(nudge(), "2026-12-08")).toEqual({
      kind: "game",
      gameId: "g-1",
      periodKey: "2026-12-08",
    });
    expect(inboxRowTarget(accepted, "2026-12-08")).toEqual({ kind: "profile", userId: "u-sam" });
    expect(inboxRowTarget(joined, "2026-12-08")).toEqual({ kind: "profile", userId: "u-sam" });
  });

  it("opens today for a challenge whose day is not the viewer's; a poke keeps its day (C5)", () => {
    const dayOld = nudge({ kind: "challenge", periodKey: "2026-12-07" });
    const dayAhead = nudge({ kind: "challenge", periodKey: "2026-12-09" });
    expect(inboxRowTarget(dayOld, "2026-12-08")).toEqual({
      kind: "game",
      gameId: "g-1",
      periodKey: "2026-12-08",
    });
    expect(inboxRowTarget(dayAhead, "2026-12-08")).toMatchObject({ periodKey: "2026-12-08" });
    expect(inboxRowTarget(nudge({ kind: "challenge" }), "2026-12-08")).toMatchObject({
      periodKey: "2026-12-08",
    });
    expect(inboxRowTarget(nudge({ periodKey: "2026-12-07" }), "2026-12-08")).toMatchObject({
      periodKey: "2026-12-07",
    });
  });
});

describe("badges", () => {
  it("shows nothing at zero, the count to 9, then 9+", () => {
    expect(badgeLabel(0)).toBeNull();
    expect(badgeLabel(undefined)).toBeNull();
    expect(badgeLabel(null)).toBeNull();
    expect(badgeLabel(-1)).toBeNull();
    expect(badgeLabel(1)).toBe("1");
    expect(badgeLabel(9)).toBe("9");
    expect(badgeLabel(10)).toBe("9+");
  });

  it("names the counts for screen readers", () => {
    expect(inboxButtonLabel(undefined)).toBe("Inbox");
    expect(inboxButtonLabel(1)).toBe("Inbox, 1 new");
    expect(inboxButtonLabel(4)).toBe("Inbox, 4 new");
    expect(profileButtonLabel(0)).toBe("Profile");
    expect(profileButtonLabel(1)).toBe("Profile, 1 friend request");
    expect(profileButtonLabel(3)).toBe("Profile, 3 friend requests");
  });

  it("words the friend count", () => {
    expect(friendCountLabel(0)).toBe("No friends yet");
    expect(friendCountLabel(1)).toBe("1 friend");
    expect(friendCountLabel(12)).toBe("12 friends");
  });
});

describe("knownInboxItems", () => {
  it("drops a kind this client does not know, keeps the rest in order", () => {
    const future = { id: "z-1", at: "2026-12-08T09:00:00.000Z", user: sam, kind: "gift" };
    const out = knownInboxItems([nudge(), future, accepted, joined]);
    expect(out.map((i) => i.id)).toEqual(["n-1", "f-1", "j-1"]);
    // Every kept row can be worded and iconed without throwing.
    for (const item of out) {
      expect(inboxCopyText(item)).toBeTruthy();
      expect(inboxKindIcon(item.kind)).toBeTruthy();
    }
  });

  it("drops a known kind missing what its row needs", () => {
    const noGame = { ...nudge(), game: undefined };
    const noUser = { ...accepted, user: null };
    expect(knownInboxItems([noGame, noUser, null, "x"])).toEqual([]);
  });

  it("an absent list is empty", () => {
    expect(knownInboxItems(undefined)).toEqual([]);
  });
});

describe("team messages", () => {
  const team = { id: "u-admin", displayName: "HighScore", avatarVersion: null };
  const reply: InboxItem = {
    id: "message:m-1",
    at: "2026-12-09T10:00:00.000Z",
    user: team,
    kind: "team_message",
    feedbackId: "fb-1",
    text: "Fixed, thanks!",
  };
  const direct: InboxItem = { ...reply, id: "message:m-2", feedbackId: null, text: "Welcome" };

  it("say who wrote and what, with a message icon", () => {
    expect(inboxCopyText(reply)).toBe("HighScore replied to your feedback: Fixed, thanks!");
    expect(inboxCopyText(direct)).toBe("HighScore: Welcome");
    expect(inboxKindIcon("team_message")).toBe("message");
  });

  it("name the admin who wrote, keeping the team's name beside it", () => {
    expect(inboxCopyText({ ...reply, adminName: "Josh" })).toBe(
      "Josh (HighScore dev) replied to your feedback: Fixed, thanks!",
    );
    expect(inboxCopyText({ ...direct, adminName: "Josh" })).toBe("Josh (HighScore dev): Welcome");
    expect(inboxCopy({ ...direct, adminName: "Josh" })[0]).toEqual({
      text: "Josh (HighScore dev)",
      strong: true,
    });
    // Unknown (null, blank) or from an older server (absent): the team.
    expect(inboxCopyText({ ...direct, adminName: null })).toBe("HighScore: Welcome");
    expect(inboxCopyText({ ...direct, adminName: "  " })).toBe("HighScore: Welcome");
  });

  it("open their thread on the feedback page", () => {
    expect(inboxRowTarget(reply, "2026-12-10")).toEqual({ kind: "thread", threadId: "fb-1" });
    expect(inboxRowTarget(direct, "2026-12-10")).toEqual({ kind: "thread", threadId: "direct" });
  });

  it("are kept when well formed", () => {
    expect(knownInboxItems([reply, direct, { ...reply, id: "bad", text: 3 }])).toEqual([
      reply,
      direct,
    ]);
  });
});
