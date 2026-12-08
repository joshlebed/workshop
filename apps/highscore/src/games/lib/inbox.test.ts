import type { InboxItem, InboxNudgeItem } from "@workshop/shared/games";
import { describe, expect, it } from "vitest";
import {
  badgeLabel,
  friendCountLabel,
  groupInbox,
  inboxButtonLabel,
  inboxCopy,
  inboxCopyText,
  inboxKindLabel,
  inboxRowTarget,
  isNewInboxItem,
  isPlayedChallenge,
  profileButtonLabel,
} from "./inbox";

const sam = { id: "u-sam", displayName: "Sam", avatarVersion: null };
const game = { id: "g-1", title: "Wordle", iconUrl: null, scoreUnit: null };
const score = { scoreValue: 3, scoreRaw: "Wordle 1,234 3/6" };

function nudge(over: Partial<InboxNudgeItem> = {}): InboxNudgeItem {
  return {
    id: "n-1",
    at: "2026-12-08T10:00:00.000Z",
    user: sam,
    kind: "poke",
    game,
    periodKey: "2026-12-08",
    senderScore: score,
    viewerScore: null,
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

  it("labels pokes and challenges apart", () => {
    expect(inboxKindLabel(nudge())).toBe("Poke");
    expect(inboxKindLabel(nudge({ kind: "challenge" }))).toBe("Challenge");
    expect(inboxKindLabel(accepted)).toBe("New friend");
    expect(inboxKindLabel(joined)).toBe("Joined by link");
  });
});

describe("played and targets", () => {
  it("a challenge with the viewer's score is Played; a poke never is", () => {
    expect(isPlayedChallenge(nudge({ kind: "challenge" }))).toBe(false);
    expect(isPlayedChallenge(nudge({ kind: "challenge", viewerScore: score }))).toBe(true);
    expect(isPlayedChallenge(nudge({ kind: "poke", viewerScore: score }))).toBe(false);
  });

  it("opens the game's day for a nudge, the person otherwise", () => {
    expect(inboxRowTarget(nudge())).toEqual({
      kind: "game",
      gameId: "g-1",
      periodKey: "2026-12-08",
    });
    expect(inboxRowTarget(accepted)).toEqual({ kind: "profile", userId: "u-sam" });
    expect(inboxRowTarget(joined)).toEqual({ kind: "profile", userId: "u-sam" });
  });
});

describe("new marking and grouping", () => {
  const items: InboxItem[] = [nudge(), accepted, joined];

  it("never opened: everything is new", () => {
    expect(isNewInboxItem(nudge(), null)).toBe(true);
    expect(groupInbox(items, null)).toEqual([{ key: "new", title: "New", items }]);
  });

  it("splits at the last open, keeping the server's order", () => {
    const sections = groupInbox(items, "2026-12-07T00:00:00.000Z");
    expect(sections.map((s) => [s.title, s.items.map((i) => i.id)])).toEqual([
      ["New", ["n-1", "f-1"]],
      ["Earlier", ["j-1"]],
    ]);
  });

  it("a row at exactly the open stamp is read", () => {
    expect(isNewInboxItem(nudge(), "2026-12-08T10:00:00.000Z")).toBe(false);
  });

  it("nothing new: one section that does not say Earlier", () => {
    expect(groupInbox(items, "2026-12-09T00:00:00.000Z").map((s) => s.title)).toEqual([
      "Last 7 days",
    ]);
  });

  it("empty inbox: no sections", () => {
    expect(groupInbox([], null)).toEqual([]);
  });

  it("an unreadable stamp marks nothing new", () => {
    expect(isNewInboxItem(nudge(), "not a date")).toBe(false);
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
    expect(profileButtonLabel(0)).toBe("You");
    expect(profileButtonLabel(1)).toBe("You, 1 friend request");
    expect(profileButtonLabel(3)).toBe("You, 3 friend requests");
  });

  it("words the friend count", () => {
    expect(friendCountLabel(0)).toBe("No friends yet");
    expect(friendCountLabel(1)).toBe("1 friend");
    expect(friendCountLabel(12)).toBe("12 friends");
  });
});
