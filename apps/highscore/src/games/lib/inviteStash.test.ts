import { describe, expect, it } from "vitest";
import {
  isNewAccount,
  OTHER_LINK_STASH_KEYS,
  PENDING_CHALLENGE_LINK_TOKEN_KEY,
  PENDING_FRIEND_INVITE_TOKEN_KEY,
  PENDING_GAME_SHARE_TOKEN_KEY,
  PENDING_LINK_STASH_KEYS,
  pendingLinkRoute,
} from "./inviteStash";

const now = Date.parse("2026-12-08T12:00:00Z");
const old = { createdAt: "2025-01-01T00:00:00Z", now };
const fresh = { createdAt: "2026-12-08T11:58:00Z", now };
const none = { friendInvite: null, challenge: null, gameShare: null };

describe("pendingLinkRoute", () => {
  it("goes home with nothing stashed", () => {
    expect(pendingLinkRoute(none, old)).toBe("/");
    expect(pendingLinkRoute({ ...none, challenge: "  " }, old)).toBe("/");
  });
  it("returns to each kind of link", () => {
    expect(pendingLinkRoute({ ...none, friendInvite: "f1" }, old)).toBe("/friends/accept/f1");
    expect(pendingLinkRoute({ ...none, gameShare: "g1" }, old)).toBe("/g/g1");
    expect(pendingLinkRoute({ ...none, challenge: "c1" }, old)).toBe("/c/c1");
  });
  it("marks a challenge link opened by a new account", () => {
    expect(pendingLinkRoute({ ...none, challenge: "c1" }, fresh)).toBe("/c/c1?new=1");
    expect(pendingLinkRoute({ ...none, gameShare: "g1" }, fresh)).toBe("/g/g1");
  });
  it("follows the attribution order when several are stashed", () => {
    expect(pendingLinkRoute({ friendInvite: "f1", challenge: "c1", gameShare: "g1" }, old)).toBe(
      "/friends/accept/f1",
    );
    expect(pendingLinkRoute({ ...none, challenge: "c1", gameShare: "g1" }, old)).toBe("/c/c1");
  });
});

describe("isNewAccount", () => {
  it("is an account made within the hour", () => {
    expect(isNewAccount(fresh.createdAt, now)).toBe(true);
    expect(isNewAccount("2026-12-08T10:59:00Z", now)).toBe(false);
    expect(isNewAccount(null, now)).toBe(false);
    expect(isNewAccount("not a date", now)).toBe(false);
  });
});

describe("OTHER_LINK_STASH_KEYS", () => {
  it("lets the link opened last win", () => {
    expect(OTHER_LINK_STASH_KEYS.challenge).toEqual([
      PENDING_FRIEND_INVITE_TOKEN_KEY,
      PENDING_GAME_SHARE_TOKEN_KEY,
    ]);
    expect(OTHER_LINK_STASH_KEYS.oldLink).toEqual([PENDING_CHALLENGE_LINK_TOKEN_KEY]);
  });
});

describe("PENDING_LINK_STASH_KEYS", () => {
  it("names every stash pendingLinkRoute reads", () => {
    expect([...PENDING_LINK_STASH_KEYS].sort()).toEqual(
      [
        PENDING_FRIEND_INVITE_TOKEN_KEY,
        PENDING_CHALLENGE_LINK_TOKEN_KEY,
        PENDING_GAME_SHARE_TOKEN_KEY,
      ].sort(),
    );
  });
});
