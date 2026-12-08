import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendExpoPushMessages, getDb } = vi.hoisted(() => ({
  sendExpoPushMessages: vi.fn(),
  getDb: vi.fn(),
}));
vi.mock("./expoPush.js", () => ({ sendExpoPushMessages }));
vi.mock("../db/client.js", () => ({ getDb }));

// The url rule follows the pokes v2 gate, so the test drives the gate itself
// instead of depending on the constant's current value.
const flags = vi.hoisted(() => ({ public: false }));
vi.mock("@workshop/shared/constants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@workshop/shared/constants")>();
  return {
    ...actual,
    get POKES_V2_PUBLIC() {
      return flags.public;
    },
  };
});

import {
  buildFriendAcceptedPushMessages,
  buildFriendRequestPushMessages,
  buildLinkJoinedPushMessages,
  sendFriendAcceptedPush,
  sendFriendRequestPush,
  sendLinkJoinedPush,
} from "./friendRequestPush.js";

// The admin address: pokes v2 is on for it before the switch (lib/admin.ts).
const V2_RECIPIENT = { email: "joshlebed@gmail.com" };

describe("buildFriendRequestPushMessages", () => {
  it("opens the You page for a recipient v2 is on for, the Friends screen otherwise", () => {
    const [v2] = buildFriendRequestPushMessages(
      { id: "u-1", displayName: "J" },
      ["t"],
      V2_RECIPIENT,
    );
    expect(v2?.data?.url).toBe("highscore:///profile");
    const [v1] = buildFriendRequestPushMessages({ id: "u-1", displayName: "J" }, ["t"], {
      email: "player@example.test",
    });
    expect(v1?.data?.url).toBe("highscore:///friends");

    // Once pokes v2 is public, every recipient has the requests on the You page.
    flags.public = true;
    try {
      const [everyone] = buildFriendRequestPushMessages({ id: "u-1", displayName: "J" }, ["t"], {
        email: "player@example.test",
      });
      expect(everyone?.data?.url).toBe("highscore:///profile");
    } finally {
      flags.public = false;
    }
  });

  it("builds one message per token naming the inviter, with a routable data payload", () => {
    const messages = buildFriendRequestPushMessages(
      { id: "u-1", displayName: "Josh" },
      ["tok-a", "tok-b"],
      V2_RECIPIENT,
    );
    expect(messages).toEqual([
      {
        to: "tok-a",
        title: "New friend request",
        body: "Josh wants to be friends on HighScore",
        data: { kind: "friend_request", userId: "u-1", url: "highscore:///profile" },
        sound: "default",
      },
      {
        to: "tok-b",
        title: "New friend request",
        body: "Josh wants to be friends on HighScore",
        data: { kind: "friend_request", userId: "u-1", url: "highscore:///profile" },
        sound: "default",
      },
    ]);
  });

  it("says 'Someone' for a missing or blank display name", () => {
    for (const displayName of [null, "", "   "]) {
      const [message] = buildFriendRequestPushMessages(
        { id: "u-1", displayName },
        ["tok"],
        V2_RECIPIENT,
      );
      expect(message?.body).toBe("Someone wants to be friends on HighScore");
    }
  });

  it("trims the display name", () => {
    const [message] = buildFriendRequestPushMessages(
      { id: "u-1", displayName: "  Ann " },
      ["t"],
      V2_RECIPIENT,
    );
    expect(message?.body).toBe("Ann wants to be friends on HighScore");
  });

  it("returns nothing without tokens", () => {
    expect(
      buildFriendRequestPushMessages({ id: "u-1", displayName: "Josh" }, [], V2_RECIPIENT),
    ).toEqual([]);
  });
});

describe("friend news pushes (pokes v2)", () => {
  it("tells the requester their request was accepted, opening the accepter's profile", () => {
    expect(buildFriendAcceptedPushMessages({ id: "u-2", displayName: " Ann " }, ["t"])).toEqual([
      {
        to: "t",
        title: "Ann accepted your friend request",
        body: "See what they play",
        data: { kind: "friend_accepted", userId: "u-2", url: "highscore:///friends/u-2" },
        sound: "default",
      },
    ]);
    const [anon] = buildFriendAcceptedPushMessages({ id: "u-2", displayName: null }, ["t"]);
    expect(anon?.title).toBe("A friend accepted your friend request");
  });

  it("tells a challenger someone joined through their link", () => {
    expect(
      buildLinkJoinedPushMessages(
        { id: "u-3", displayName: "Bo" },
        { id: "g-1", title: "MapTap" },
        ["t"],
      ),
    ).toEqual([
      {
        to: "t",
        title: "Bo joined through your MapTap challenge",
        body: "You're friends now",
        data: {
          kind: "link_joined",
          userId: "u-3",
          gameId: "g-1",
          url: "highscore:///friends/u-3",
        },
        sound: "default",
      },
    ]);
  });
});

describe("sendFriendRequestPush", () => {
  beforeEach(() => {
    // The failure path logs, and the logger reads config.
    process.env.STAGE = "local";
    process.env.DATABASE_URL = "postgres://test";
    process.env.SESSION_SECRET = "x".repeat(32);
    sendExpoPushMessages.mockReset();
    getDb.mockReset();
  });

  it("never throws when the DB lookup fails", async () => {
    getDb.mockImplementation(() => {
      throw new Error("db down");
    });
    await expect(sendFriendRequestPush("a", "b")).resolves.toBeUndefined();
    await expect(sendFriendAcceptedPush("a", "b")).resolves.toBeUndefined();
    await expect(
      sendLinkJoinedPush("a", "b", { id: "g", title: "MapTap" }),
    ).resolves.toBeUndefined();
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
  });
});
