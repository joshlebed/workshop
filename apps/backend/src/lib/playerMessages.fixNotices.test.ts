// Fix notices (lib/playerMessages.ts): one admin-approved message stored in
// many feedback threads inside the caller's transaction, then pushed after
// commit. Real SQL against PGlite with the actual drizzle/ migrations; Expo is
// a stub and every recipient is synthetic.

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "./config.js";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../db/client.js", () => ({ getDb: () => testDb }));

type Push = {
  recipientId: string;
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
};
type Outcome = { to: string; status: "ok" | "error" | "request_failed" };
const { sendExpoPushMessages } = vi.hoisted(() => ({
  sendExpoPushMessages: vi.fn(async (messages: { to: string }[], _opts?: unknown) => ({
    sent: messages.length,
    failed: 0,
    prunedTokens: [] as string[],
    outcomes: messages.map((m) => ({ to: m.to, status: "ok" }) as Outcome),
  })),
}));
vi.mock("./expoPush.js", () => ({ sendExpoPushMessages }));

import {
  FIX_NOTICE_MAX_RECIPIENTS,
  loadMyThreads,
  pushFixNotices,
  storeFixNotices,
} from "./playerMessages.js";
import type { DbClient } from "./sql.js";

const adminId = "00000000-0000-4000-8000-000000000a01";
const oneDevice = "00000000-0000-4000-8000-000000000a02";
const twoDevices = "00000000-0000-4000-8000-000000000a03";
const noDevice = "00000000-0000-4000-8000-000000000a04";

const db = () => testDb as unknown as DbClient;

async function rows<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  return (await client.query<T>(query, params)).rows;
}

async function feedbackFrom(userId: string, body = "It broke"): Promise<string> {
  const [row] = await rows<{ id: string }>(
    `INSERT INTO feedback (user_id, body) VALUES ($1, $2) RETURNING id`,
    [userId, body],
  );
  if (!row) throw new Error("no feedback row");
  return row.id;
}

function pushedCalls(): Push[][] {
  return sendExpoPushMessages.mock.calls.map((call) => call[0] as unknown as Push[]);
}

async function pushedFlags(): Promise<Record<string, boolean>> {
  const stored = await rows<{ id: string; pushed: boolean }>(
    `SELECT id, pushed FROM player_messages`,
  );
  return Object.fromEntries(stored.map((r) => [r.id, r.pushed]));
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
       ($1, 'admin@example.test', 'Admin'),
       ($2, 'one@example.test', 'One'),
       ($3, 'two@example.test', 'Two'),
       ($4, 'none@example.test', 'None')`,
    [adminId, oneDevice, twoDevices, noDevice],
  );
  await rows(
    `INSERT INTO push_tokens (user_id, expo_push_token, platform, timezone) VALUES
       ($1, 'ExponentPushToken[one]', 'ios', 'UTC'),
       ($2, 'ExponentPushToken[two-a]', 'ios', 'UTC'),
       ($2, 'ExponentPushToken[two-b]', 'ios', 'UTC')`,
    [oneDevice, twoDevices],
  );
}, 60_000);

beforeEach(async () => {
  await rows(`DELETE FROM player_messages`);
  await rows(`DELETE FROM feedback`);
  sendExpoPushMessages.mockClear();
});

describe("storeFixNotices", () => {
  it("stores one private team message per recipient in its own thread, and pushes nothing", async () => {
    const a = await feedbackFrom(oneDevice);
    const b = await feedbackFrom(twoDevices);
    const c = await feedbackFrom(noDevice);
    const recipients = [
      { userId: twoDevices, feedbackId: b },
      { userId: oneDevice, feedbackId: a },
      { userId: noDevice, feedbackId: c },
    ];

    const stored = await testDb.transaction((tx) =>
      storeFixNotices(tx as unknown as DbClient, { adminId, body: "Fixed in 1.4", recipients }),
    );

    expect(stored.map(({ userId, feedbackId }) => ({ userId, feedbackId }))).toEqual(recipients);
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
    const saved = await rows<Record<string, unknown>>(
      `SELECT id, user_id, feedback_id, author_id, from_admin, body, pushed FROM player_messages`,
    );
    expect(saved).toHaveLength(3);
    for (const notice of stored) {
      expect(saved).toContainEqual({
        id: notice.id,
        user_id: notice.userId,
        feedback_id: notice.feedbackId,
        author_id: adminId,
        from_admin: true,
        body: "Fixed in 1.4",
        pushed: false,
      });
    }

    // Each player sees it only in their own thread, as a team message they can answer.
    const threads = await loadMyThreads(db(), oneDevice, (key) => key);
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({
      id: a,
      canReply: true,
      messages: [{ fromAdmin: true, body: "Fixed in 1.4", adminName: "Admin" }],
    });
  });

  it("rolls back with the caller's transaction", async () => {
    const a = await feedbackFrom(oneDevice);
    await expect(
      testDb.transaction(async (tx) => {
        await storeFixNotices(tx as unknown as DbClient, {
          adminId,
          body: "Fixed",
          recipients: [{ userId: oneDevice, feedbackId: a }],
        });
        throw new Error("revision lock lost");
      }),
    ).rejects.toThrow("revision lock lost");
    expect(await rows(`SELECT 1 FROM player_messages`)).toHaveLength(0);
  });

  it("stores nothing for no recipients", async () => {
    expect(await storeFixNotices(db(), { adminId, body: "Fixed", recipients: [] })).toEqual([]);
    expect(await rows(`SELECT 1 FROM player_messages`)).toHaveLength(0);
  });

  it("refuses a repeated feedback id and more than the cap", async () => {
    const a = await feedbackFrom(oneDevice);
    await expect(
      storeFixNotices(db(), {
        adminId,
        body: "Fixed",
        recipients: [
          { userId: oneDevice, feedbackId: a },
          { userId: oneDevice, feedbackId: a },
        ],
      }),
    ).rejects.toThrow(/repeat/);

    const many = Array.from({ length: FIX_NOTICE_MAX_RECIPIENTS + 1 }, () => ({
      userId: oneDevice,
      feedbackId: a,
    }));
    await expect(
      storeFixNotices(db(), { adminId, body: "Fixed", recipients: many }),
    ).rejects.toThrow(/at most/);
    expect(await rows(`SELECT 1 FROM player_messages`)).toHaveLength(0);
  });

  it("stores the full cap in one insert", async () => {
    const recipients = [];
    for (let i = 0; i < FIX_NOTICE_MAX_RECIPIENTS; i++)
      recipients.push({
        userId: noDevice,
        feedbackId: await feedbackFrom(noDevice, `report ${i}`),
      });
    const stored = await storeFixNotices(db(), { adminId, body: "Fixed", recipients });
    expect(stored.map((s) => s.feedbackId)).toEqual(recipients.map((r) => r.feedbackId));
    expect(await rows(`SELECT 1 FROM player_messages`)).toHaveLength(FIX_NOTICE_MAX_RECIPIENTS);
  });
});

describe("pushFixNotices", () => {
  async function storeThree(body = "Fixed in 1.4") {
    const recipients = [
      { userId: oneDevice, feedbackId: await feedbackFrom(oneDevice) },
      { userId: twoDevices, feedbackId: await feedbackFrom(twoDevices) },
      { userId: noDevice, feedbackId: await feedbackFrom(noDevice) },
    ];
    return storeFixNotices(db(), { adminId, body, recipients });
  }

  it("pushes every device in one batch with the reply copy and the thread's link", async () => {
    const [one, two, none] = await storeThree(`Fixed.\n\n${"x".repeat(300)}`);
    if (!one || !two || !none) throw new Error("missing notices");
    await pushFixNotices(db(), [one, two, none], `Fixed.\n\n${"x".repeat(300)}`);

    const calls = pushedCalls();
    expect(calls).toHaveLength(1);
    expect(sendExpoPushMessages.mock.calls[0]?.[1]).toMatchObject({ category: "admin_message" });
    const batch = calls[0] ?? [];
    expect(batch.map((p) => p.to).sort()).toEqual([
      "ExponentPushToken[one]",
      "ExponentPushToken[two-a]",
      "ExponentPushToken[two-b]",
    ]);
    for (const push of batch) {
      const notice = push.recipientId === oneDevice ? one : two;
      expect(push).toMatchObject({
        title: "HighScore replied to your feedback",
        data: {
          kind: "team_message",
          feedbackId: notice.feedbackId,
          url: `highscore:///feedback?thread=${notice.feedbackId}`,
        },
      });
      // One line, cut like an ordinary reply's push.
      expect(push.body).toHaveLength(178);
      expect(push.body.startsWith("Fixed. xxx")).toBe(true);
      expect(push.body.endsWith("…")).toBe(true);
    }

    expect(await pushedFlags()).toEqual({ [one.id]: true, [two.id]: true, [none.id]: false });
  });

  it("records pushed per message from Expo's per-device outcomes", async () => {
    const [one, two, none] = await storeThree();
    if (!one || !two || !none) throw new Error("missing notices");
    sendExpoPushMessages.mockImplementationOnce(async (messages: { to: string }[]) => {
      const outcomes = messages.map(
        (m): Outcome => ({
          to: m.to,
          // One player's only device fails; the other keeps one of two.
          status: m.to === "ExponentPushToken[two-b]" ? "ok" : "error",
        }),
      );
      return { sent: 1, failed: outcomes.length - 1, prunedTokens: [], outcomes };
    });
    await pushFixNotices(db(), [one, two, none], "Fixed");
    expect(await pushedFlags()).toEqual({ [one.id]: false, [two.id]: true, [none.id]: false });
  });

  it("does not call Expo when no recipient has a device", async () => {
    const notices = await storeFixNotices(db(), {
      adminId,
      body: "Fixed",
      recipients: [{ userId: noDevice, feedbackId: await feedbackFrom(noDevice) }],
    });
    await pushFixNotices(db(), notices, "Fixed");
    await pushFixNotices(db(), [], "Fixed");
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
    expect(Object.values(await pushedFlags())).toEqual([false]);
  });

  it("never throws: an Expo failure leaves the messages stored and unpushed", async () => {
    const notices = await storeThree();
    sendExpoPushMessages.mockRejectedValueOnce(new Error("prune failed"));
    await expect(pushFixNotices(db(), notices, "Fixed")).resolves.toBeUndefined();
    expect(Object.values(await pushedFlags())).toEqual([false, false, false]);
  });

  it("never throws: a database failure is swallowed", async () => {
    const notices = await storeThree();
    const broken = {
      select: () => {
        throw new Error("connection reset");
      },
    } as unknown as DbClient;
    await expect(pushFixNotices(broken, notices, "Fixed")).resolves.toBeUndefined();
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
  });
});
