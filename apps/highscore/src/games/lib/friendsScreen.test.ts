import type { FriendRequestSummary, FriendSummary, MutualSummary } from "@workshop/shared/friends";
import { describe, expect, it } from "vitest";
import { addSeenRows, friendsScreenRows } from "./friendsScreen";

const friend = (id: string): FriendSummary => ({
  userId: id,
  displayName: id,
  avatarVersion: null,
  friendsSince: "2026-12-01T00:00:00.000Z",
});
const request = (id: string): FriendRequestSummary => ({
  userId: id,
  displayName: id,
  requestedAt: "2026-12-01T00:00:00.000Z",
});
const mutual = (id: string): MutualSummary => ({
  userId: id,
  displayName: id,
  mutualCount: 1,
  mutualFriends: [],
});
const base = {
  inbound: [] as FriendRequestSummary[],
  friends: [] as FriendSummary[],
  friendsSettled: true,
  mutuals: [] as MutualSummary[],
  showRequests: true,
  showRequestsNotice: false,
};

describe("friendsScreenRows", () => {
  it("lays out requests, friends and suggestions with their labels, in order", () => {
    const rows = friendsScreenRows({
      ...base,
      inbound: [request("r1")],
      friends: [friend("f1"), friend("f2")],
      mutuals: [mutual("m1"), mutual("r1")],
    });
    expect(rows.map((r) => r.key)).toEqual([
      "label-requests",
      "request-r1",
      "label-friends",
      "friend-f1",
      "friend-f2",
      "label-mutuals",
      "mutual-m1",
    ]);
    expect(rows[0]).toMatchObject({ text: "1 friend request" });
    expect(rows[2]).toMatchObject({ text: "2 friends" });
  });

  it("keeps requests off the screen for pokes v2 (they live on Profile)", () => {
    const rows = friendsScreenRows({ ...base, inbound: [request("r1")], showRequests: false });
    expect(rows.map((r) => r.kind)).toEqual(["friendsState"]);
  });

  it("stands one state row in for friends while loading, failed or empty", () => {
    expect(friendsScreenRows({ ...base, friendsSettled: false }).map((r) => r.kind)).toEqual([
      "friendsState",
    ]);
    expect(friendsScreenRows(base).map((r) => r.kind)).toEqual(["friendsState"]);
  });

  it("puts the requests notice under the suggestions label", () => {
    const rows = friendsScreenRows({ ...base, mutuals: [mutual("m1")], showRequestsNotice: true });
    expect(rows.map((r) => r.kind)).toEqual(["friendsState", "label", "requestsNotice", "mutual"]);
  });
});

describe("addSeenRows", () => {
  it("adds new keys and keeps the old ones", () => {
    const seen = addSeenRows(new Set(["a"]), ["b", "c"]);
    expect([...seen].sort()).toEqual(["a", "b", "c"]);
  });

  it("returns the same set when nothing is new, so state does not change", () => {
    const seen = new Set(["a", "b"]);
    expect(addSeenRows(seen, ["a", "b"])).toBe(seen);
    expect(addSeenRows(seen, [])).toBe(seen);
  });
});
