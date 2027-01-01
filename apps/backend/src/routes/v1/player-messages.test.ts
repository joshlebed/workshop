// Threads between a player and the team (lib/playerMessages.ts): the admin's
// reply to feedback and direct message, the player's side (`GET
// /v1/feedback/mine`, `POST /v1/feedback/replies`), the inbox rows and badge,
// and who may write what. Real SQL against PGlite with the actual drizzle/
// migrations; Expo is a recorder.

import { PGlite } from "@electric-sql/pglite";
import type {
  AdminConversationResponse,
  AdminConversationsResponse,
  AdminFeedbackReplyResponse,
  AdminMessageUsersResponse,
  AdminSendMessageResponse,
  MyFeedbackResponse,
  PlayerReplyResponse,
} from "@workshop/shared/feedback";
import type { DeskThread } from "@workshop/shared/feedbackDesk";
import type { InboxResponse } from "@workshop/shared/games";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "../../lib/config.js";
import { signSession } from "../../lib/session.js";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../../db/client.js", () => ({ getDb: () => testDb }));

type Pushed = { to: string; title: string; body: string; data?: Record<string, unknown> };
const { sendExpoPushMessages } = vi.hoisted(() => ({
  sendExpoPushMessages: vi.fn(async (messages: { to: string }[]) => ({
    sent: messages.length,
    failed: 0,
    prunedTokens: [] as string[],
    outcomes: messages.map((m) => ({ to: m.to, status: "ok" as const })),
  })),
}));
vi.mock("../../lib/expoPush.js", () => ({ sendExpoPushMessages }));

import { buildApp } from "../../app.js";
import { countInboxUnread } from "../../lib/inbox.js";

const adminId = "00000000-0000-4000-8000-000000000901";
const playerId = "00000000-0000-4000-8000-000000000902";
const otherId = "00000000-0000-4000-8000-000000000903";

const app = buildApp();

function headers(token: string): Record<string, string> {
  return { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
}

async function rows<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  return (await client.query<T>(query, params)).rows;
}

function call(method: string, path: string, token: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: headers(token),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const admin = () => signSession(adminId);
const player = () => signSession(playerId);
const other = () => signSession(otherId);

async function feedbackFrom(userId: string, body = "The board is slow"): Promise<string> {
  const [row] = await rows<{ id: string }>(
    `INSERT INTO feedback (user_id, body) VALUES ($1, $2) RETURNING id`,
    [userId, body],
  );
  return row?.id ?? "";
}

async function mine(token = player()): Promise<MyFeedbackResponse> {
  const res = await call("GET", "/v1/feedback/mine", token);
  expect(res.status).toBe(200);
  return (await res.json()) as MyFeedbackResponse;
}

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);
  process.env.LOG_LEVEL = "error";
  resetConfigForTesting();
  testDb = drizzle(new PGlite());
  await migrate(testDb, { migrationsFolder: "./drizzle" });
  await rows(
    `INSERT INTO users (id, email, display_name) VALUES
       ($1, 'joshlebed@gmail.com', 'Josh'),
       ($2, 'player@example.com', 'Player'),
       ($3, 'other@example.com', 'Other')`,
    [adminId, playerId, otherId],
  );
  await rows(
    `INSERT INTO push_tokens (user_id, expo_push_token, platform, timezone)
     VALUES ($1, 'ExponentPushToken[player]', 'ios', 'UTC')`,
    [playerId],
  );
}, 60_000);

beforeEach(async () => {
  await rows(`DELETE FROM player_messages`);
  await rows(`DELETE FROM feedback`);
  await rows(`DELETE FROM rate_limits`);
  await rows(`DELETE FROM user_flags`);
  sendExpoPushMessages.mockClear();
});

describe("admin reply to feedback", () => {
  it("stores the reply in the thread, pushes it, and shows it to the sender", async () => {
    const feedbackId = await feedbackFrom(playerId);
    const key = `feedback/${adminId}/0123456789abcdef.jpg`;
    const res = await call("POST", `/v1/admin/feedback/${feedbackId}/replies`, admin(), {
      imageKeys: [key, key, `feedback/${playerId}/0123456789abcdef.jpg`],
      body: "  Thanks! Fixed in the next update.  ",
      close: true, // A stale client cannot close a conversation by replying.
    });
    expect(res.status).toBe(201);
    const reply = (await res.json()) as AdminFeedbackReplyResponse;
    expect(reply.delivery).toEqual({ devices: 1, pushed: true });
    expect(await rows("SELECT inbox_state FROM feedback WHERE id=$1", [feedbackId])).toEqual([
      { inbox_state: "open" },
    ]);
    expect(reply.item.messages).toMatchObject([
      { fromAdmin: true, body: "Thanks! Fixed in the next update.", adminName: "Josh" },
    ]);

    const [adminReply] = reply.item.messages ?? [];
    expect(adminReply?.images).toEqual([
      expect.stringContaining(`/v1/images/replies/${adminReply?.id}/0`),
    ]);
    expect((await mine()).threads[0]?.messages).toEqual(reply.item.messages);
    expect(JSON.stringify(reply.item.messages)).not.toContain(adminId);
    expect(await rows("select image_keys from player_messages")).toEqual([{ image_keys: [key] }]);
    const pushed = sendExpoPushMessages.mock.calls[0]?.[0] as unknown as Pushed[];
    expect(JSON.stringify(pushed)).not.toContain("images");
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({
      to: "ExponentPushToken[player]",
      title: "HighScore replied to your feedback",
      body: "Thanks! Fixed in the next update.",
      data: {
        kind: "team_message",
        feedbackId,
        url: `highscore:///feedback?thread=${feedbackId}`,
      },
    });
    const [stored] = await rows<{ pushed: boolean; author_id: string }>(
      `SELECT pushed, author_id FROM player_messages`,
    );
    expect(stored).toEqual({ pushed: true, author_id: adminId });

    const { threads } = await mine();
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({
      id: feedbackId,
      feedback: { id: feedbackId, body: "The board is slow" },
      canReply: true,
      messages: [{ fromAdmin: true, body: "Thanks! Fixed in the next update.", adminName: "Josh" }],
    });

    // The admin's view of the row carries the thread too.
    const deskRes = await call("GET", `/v1/admin/feedback-desk/thread/${feedbackId}`, admin());
    expect(((await deskRes.json()) as DeskThread).item.messages).toHaveLength(1);
  });

  it.each(["closed", "open"])(
    "preserves %s across follow-ups and rejects stale drafts",
    async (state) => {
      const id = await feedbackFrom(playerId, "Could we add a new game?");
      await rows("update feedback set inbox_state=$2 where id=$1", [id, state]);
      const path = `/v1/admin/feedback/${id}/replies`;
      const reply = { body: "Thanks for the suggestion!" };
      expect((await call("POST", path, admin(), { ...reply, revision: 0 })).status).toBe(201);
      expect((await call("POST", path, admin(), { ...reply, revision: 0 })).status).toBe(409);
      expect(
        await rows("select inbox_state,inbox_revision,status from feedback where id=$1", [id]),
      ).toEqual([{ inbox_state: state, inbox_revision: 1, status: "new" }]);
      expect(await rows("select body from player_messages where feedback_id=$1", [id])).toEqual([
        { body: reply.body },
      ]);
      expect(
        (await call("POST", path, admin(), { body: "One more detail", revision: 1 })).status,
      ).toBe(201);
      expect(await rows("select inbox_state from feedback where id=$1", [id])).toEqual([
        { inbox_state: state },
      ]);
      expect(
        (
          await call("POST", "/v1/feedback/replies", player(), {
            body: "One more thing",
            threadId: id,
          })
        ).status,
      ).toBe(201);
      expect(await rows("select inbox_state from feedback where id=$1", [id])).toEqual([
        { inbox_state: "open" },
      ]);
    },
  );

  it("shows an image-only admin reply in the inbox and uses text for the push", async () => {
    const id = await feedbackFrom(playerId);
    const key = `feedback/${adminId}/0123456789abcdef.jpg`;
    const res = await call("POST", `/v1/admin/feedback/${id}/replies`, admin(), {
      body: "",
      imageKeys: [key],
    });
    expect(res.status).toBe(201);
    expect((await mine()).threads[0]?.messages).toMatchObject([
      { body: "", images: [expect.any(String)] },
    ]);
    const inbox = await call("GET", "/v1/inbox", player());
    expect(await inbox.json()).toMatchObject({
      items: [{ kind: "team_message", text: "Image attached" }],
    });
    expect(sendExpoPushMessages.mock.calls[0]?.[0]).toMatchObject([{ body: "Image attached" }]);
  });

  it("is the admin's alone", async () => {
    const feedbackId = await feedbackFrom(otherId);
    const res = await call("POST", `/v1/admin/feedback/${feedbackId}/replies`, player(), {
      body: "I answer for the team",
    });
    expect(res.status).toBe(403);
    expect(await rows(`SELECT 1 FROM player_messages`)).toHaveLength(0);
  });

  it("404s on unknown feedback and refuses objectionable text", async () => {
    const missing = await call(
      "POST",
      "/v1/admin/feedback/00000000-0000-4000-8000-00000000ffff/replies",
      admin(),
      { body: "hello" },
    );
    expect(missing.status).toBe(404);
    const feedbackId = await feedbackFrom(playerId);
    const empty = await call("POST", `/v1/admin/feedback/${feedbackId}/replies`, admin(), {
      body: "   ",
    });
    expect(empty.status).toBe(400);
  });

  it("stores the message when the sender has no device", async () => {
    const feedbackId = await feedbackFrom(otherId);
    const res = await call("POST", `/v1/admin/feedback/${feedbackId}/replies`, admin(), {
      body: "Noted",
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as AdminFeedbackReplyResponse).delivery).toEqual({
      devices: 0,
      pushed: false,
    });
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
  });
});

describe("player replies", () => {
  it("can follow up immediately and repeatedly in their own thread", async () => {
    const feedbackId = await feedbackFrom(playerId);
    expect((await mine()).threads[0]?.canReply).toBe(true);
    const early = await call("POST", "/v1/feedback/replies", player(), {
      threadId: feedbackId,
      body: "Any news?",
    });
    expect(early.status).toBe(201);

    await call("POST", `/v1/admin/feedback/${feedbackId}/replies`, admin(), {
      body: "Which game?",
    });
    const res = await call("POST", "/v1/feedback/replies", player(), {
      threadId: feedbackId,
      body: "Wordle",
    });
    expect(res.status).toBe(201);
    const { thread } = (await res.json()) as PlayerReplyResponse;
    expect(thread.messages.map((m) => [m.fromAdmin, m.body, m.adminName])).toEqual([
      [false, "Any news?", undefined],
      [true, "Which game?", "Josh"],
      // The player's own message names no admin.
      [false, "Wordle", undefined],
    ]);
    expect(thread.messages[2]).not.toHaveProperty("adminName");

    // Someone else's thread does not exist for them.
    const stranger = await call("POST", "/v1/feedback/replies", other(), {
      threadId: feedbackId,
      body: "me too",
    });
    expect(stranger.status).toBe(404);
    expect((await mine(other())).threads).toEqual([]);
  });

  it("requires a usable image for blank follow-ups and keeps direct messages text-only", async () => {
    const threadId = await feedbackFrom(playerId);
    const key = `feedback/${playerId}/0123456789abcdef.jpg`;
    for (const imageKeys of [[], ["bad"], [`feedback/${otherId}/0123456789abcdef.jpg`]]) {
      expect(
        (await call("POST", "/v1/feedback/replies", player(), { threadId, body: "  ", imageKeys }))
          .status,
      ).toBe(400);
    }
    expect(
      (
        await call("POST", "/v1/feedback/replies", player(), {
          threadId: "direct",
          body: "",
          imageKeys: [key],
        })
      ).status,
    ).toBe(400);
    expect(await rows("select inbox_revision from feedback")).toEqual([{ inbox_revision: 0 }]);
    expect(await rows("select id from player_messages")).toHaveLength(0);
  });

  it("are refused while an admin impersonates the player", async () => {
    const feedbackId = await feedbackFrom(playerId);
    await call("POST", `/v1/admin/feedback/${feedbackId}/replies`, admin(), { body: "Hi" });
    const res = await call(
      "POST",
      "/v1/feedback/replies",
      signSession(playerId, { impersonatorUserId: adminId }),
      { threadId: feedbackId, body: "as the player" },
    );
    expect(res.status).toBe(403);
  });
});

describe("direct messages", () => {
  it("land in the inbox, badge it, and open a thread the player can answer", async () => {
    const direct = await call("POST", "/v1/feedback/replies", player(), {
      threadId: "direct",
      body: "hello?",
    });
    expect(direct.status).toBe(404);

    const res = await call("POST", "/v1/admin/messages", admin(), {
      userId: playerId,
      body: "Welcome to HighScore! Tell us what you think.",
    });
    expect(res.status).toBe(201);
    const sent = (await res.json()) as AdminSendMessageResponse;
    expect(sent.delivery).toEqual({ devices: 1, pushed: true });
    expect(sent.conversation.messages).toMatchObject([{ fromAdmin: true, adminName: "Josh" }]);
    const pushed = sendExpoPushMessages.mock.calls[0]?.[0] as unknown as Pushed[];
    expect(pushed[0]).toMatchObject({
      title: "HighScore",
      data: { kind: "team_message", feedbackId: null, url: "highscore:///feedback?thread=direct" },
    });

    const inboxRes = await call("GET", "/v1/inbox", player());
    const inbox = (await inboxRes.json()) as InboxResponse;
    expect(inbox.items).toMatchObject([
      {
        kind: "team_message",
        feedbackId: null,
        text: "Welcome to HighScore! Tell us what you think.",
        // The row stays the team's; the admin is named beside it.
        user: { id: playerId, displayName: "HighScore", avatarVersion: null },
        adminName: "Josh",
      },
    ]);
    expect(inbox.unreadCount).toBe(1);
    // The home badge counts it the same way.
    expect(await countInboxUnread(playerId)).toBe(1);

    const { threads } = await mine();
    expect(threads).toMatchObject([
      { id: "direct", feedback: null, canReply: true, messages: [{ adminName: "Josh" }] },
    ]);

    const answer = await call("POST", "/v1/feedback/replies", player(), {
      threadId: "direct",
      body: "Love it",
    });
    expect(answer.status).toBe(201);

    const convo = await call("GET", `/v1/admin/messages/${playerId}`, admin());
    expect(((await convo.json()) as AdminConversationResponse).messages.map((m) => m.body)).toEqual(
      ["Welcome to HighScore! Tell us what you think.", "Love it"],
    );
    const listRes = await call("GET", "/v1/admin/messages", admin());
    const list = (await listRes.json()) as AdminConversationsResponse;
    expect(list.conversations).toMatchObject([
      { user: { id: playerId, devices: 1 }, lastMessage: { fromAdmin: false, body: "Love it" } },
    ]);
  });

  it("are the admin's alone, and need an account", async () => {
    const res = await call("POST", "/v1/admin/messages", player(), {
      userId: otherId,
      body: "hi",
    });
    expect(res.status).toBe(403);
    for (const path of ["/v1/admin/messages", `/v1/admin/messages/${otherId}`]) {
      expect((await call("GET", path, player())).status).toBe(403);
    }
    const missing = await call("POST", "/v1/admin/messages", admin(), {
      userId: "00000000-0000-4000-8000-00000000ffff",
      body: "hi",
    });
    expect(missing.status).toBe(404);
  });

  it("find players by name or email", async () => {
    const res = await call("GET", "/v1/admin/messages/users?q=play", admin());
    const { users } = (await res.json()) as AdminMessageUsersResponse;
    expect(users).toEqual([
      { id: playerId, displayName: "Player", email: "player@example.com", devices: 1 },
    ]);
  });

  it("name the admin by their current name, never an id or email", async () => {
    await call("POST", "/v1/admin/messages", admin(), { userId: playerId, body: "Hi" });
    await rows(`UPDATE users SET display_name = 'Joshua' WHERE id = $1`, [adminId]);
    try {
      const { threads } = await mine();
      expect(threads[0]?.messages).toMatchObject([{ adminName: "Joshua" }]);
      const inbox = (await (await call("GET", "/v1/inbox", player())).json()) as InboxResponse;
      expect(inbox.items).toMatchObject([{ kind: "team_message", adminName: "Joshua" }]);
      const list = (await (
        await call("GET", "/v1/admin/messages", admin())
      ).json()) as AdminConversationsResponse;
      expect(list.conversations[0]?.lastMessage).toMatchObject({ adminName: "Joshua" });
      const text = JSON.stringify(threads);
      expect(text).not.toContain("joshlebed@gmail.com");
      expect(text).not.toContain(adminId);
      expect(JSON.stringify(inbox)).not.toContain("joshlebed@gmail.com");
    } finally {
      await rows(`UPDATE users SET display_name = 'Josh' WHERE id = $1`, [adminId]);
    }
  });

  it("fall back to the team when the admin is unknown", async () => {
    // An author whose account is gone (`author_id` set null on delete).
    await rows(
      `INSERT INTO player_messages (user_id, feedback_id, author_id, from_admin, body)
       VALUES ($1, NULL, NULL, true, 'From the past')`,
      [playerId],
    );
    const { threads } = await mine();
    expect(threads[0]?.messages).toEqual([
      expect.objectContaining({ fromAdmin: true, body: "From the past", adminName: null }),
    ]);
    const inbox = (await (await call("GET", "/v1/inbox", player())).json()) as InboxResponse;
    expect(inbox.items).toMatchObject([
      { kind: "team_message", adminName: null, user: { displayName: "HighScore" } },
    ]);
  });

  it("go with the player's account", async () => {
    await call("POST", "/v1/admin/messages", admin(), { userId: otherId, body: "hi" });
    await rows(`DELETE FROM users WHERE id = $1`, [otherId]);
    expect(await rows(`SELECT 1 FROM player_messages`)).toHaveLength(0);
    await rows(
      `INSERT INTO users (id, email, display_name) VALUES ($1, 'other@example.com', 'Other')`,
      [otherId],
    );
  });
});
