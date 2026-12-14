// Messages between a player and the HighScore team (`player_messages`). Two
// kinds of thread:
//
// - a feedback thread: the admin answers a feedback row in the app
//   (`POST /v1/admin/feedback/:id/replies`) and the sender answers back
//   (`POST /v1/feedback/replies`);
// - the direct conversation (`feedback_id` NULL, thread id `direct`): the admin
//   writes to any player (`POST /v1/admin/messages`), and the player answers.
//
// Rules, all here:
// - Only the admin writes as the team (the routes gate on the real admin).
// - Players can follow up on their own feedback immediately. Direct threads
//   require a team message. The route refuses impersonated replies.
// - A team message is a row the player's inbox reads (`lib/inbox.ts`) and a
//   push to every device they registered; the push is best effort and never
//   fails the write. `pushed` records whether Expo took one.
// - Text is optional with feedback images. The player's text is theirs
//   to the operator, like feedback, so it is not content-filtered; the
//   admin's goes through the content filter in the route, like an operator push.

import { TEAM_DISPLAY_NAME } from "@workshop/shared/constants";
import type {
  AdminConversationResponse,
  AdminConversationSummary,
  AdminMessageUser,
  MyFeedbackThread,
  PlayerMessage,
  TeamMessageDelivery,
} from "@workshop/shared/feedback";
import {
  DIRECT_THREAD_ID,
  IMAGE_ONLY_PREVIEW,
  PLAYER_MESSAGE_MAX_LENGTH,
} from "@workshop/shared/feedback";
import { MAX_REPORTS } from "@workshop/shared/feedbackDesk";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { feedback, playerMessages, pushTokens, users } from "../db/schema.js";
import { toIsoString } from "./dates.js";
import { sendExpoPushMessages } from "./expoPush.js";
import { feedbackContentFields, hasFeedbackContent, isFeedbackImageKey } from "./feedbackImages.js";
import { logger } from "./logger.js";
import { type DbClient, executeRows } from "./sql.js";

/** Longest push body; the thread has the message whole. */
const PUSH_BODY_MAX = 178;

/** Most feedback threads `GET /v1/feedback/mine` returns. */
const MY_THREADS_LIMIT = 100;

/** Most messages one read returns per player. */
const MESSAGES_LIMIT = 1000;

/** Postgres `text` refuses a NUL byte; drop it instead of failing the write. */
function withoutNul(value: string): string {
  return value.replaceAll("\u0000", "");
}

const messageBodySchema = z
  .string()
  .transform((s) => withoutNul(s).trim())
  .pipe(
    z.string().min(1, "message is empty").max(PLAYER_MESSAGE_MAX_LENGTH, "message is too long"),
  );

export const playerReplySchema = (userId: string) =>
  z
    .object({
      ...feedbackContentFields(userId, PLAYER_MESSAGE_MAX_LENGTH),
      threadId: z.union([z.literal(DIRECT_THREAD_ID), z.string().uuid()]),
    })
    .refine(
      (input) => (input.threadId === DIRECT_THREAD_ID ? !!input.body : hasFeedbackContent(input)),
      "message is empty",
    );

export const adminFeedbackReplySchema = (adminId: string) =>
  z
    .object({
      ...feedbackContentFields(adminId, PLAYER_MESSAGE_MAX_LENGTH),
      revision: z.number().int().nonnegative().optional(),
    })
    .refine(hasFeedbackContent, "message is empty");

export const adminSendMessageSchema = z.object({
  userId: z.string().uuid(),
  body: messageBodySchema,
});

export const adminMessageUsersQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
});

/** Whoever wrote a message, joined on `author_id` for the admin's live name. */
const author = alias(users, "author");

const insertedColumns = {
  id: playerMessages.id,
  feedbackId: playerMessages.feedbackId,
  fromAdmin: playerMessages.fromAdmin,
  body: playerMessages.body,
  imageKeys: playerMessages.imageKeys,
  authorId: playerMessages.authorId,
  createdAt: playerMessages.createdAt,
};

/** Select from `player_messages` LEFT JOIN `author` with these. */
const messageColumns = { ...insertedColumns, authorName: author.displayName };

type MessageRow = {
  imageKeys?: string[];
  authorId?: string | null;
  id: string;
  feedbackId: string | null;
  fromAdmin: boolean;
  body: string;
  createdAt: Date | string;
  /** The author's display name today; null when unset or the account is gone. */
  authorName: string | null;
};

/**
 * A stored row as a client sees it. A team message names the admin who wrote
 * it by their current display name only (never an id or email); a player's
 * own message carries no `adminName`.
 */
function toMessage(row: MessageRow, imageUrl?: ImageUrlFor): PlayerMessage {
  // A storage key includes the writer's UUID. Use the opaque message id in
  // reply URLs so the player's thread never discloses an admin account id.
  const images =
    imageUrl && row.authorId
      ? row.imageKeys?.map((_, i) => imageUrl(`replies/${row.id}/${i}`))
      : undefined;
  return {
    id: row.id,
    fromAdmin: row.fromAdmin,
    body: row.body,
    ...(images?.length ? { images } : {}),
    createdAt: toIsoString(row.createdAt),
    ...(row.fromAdmin ? { adminName: row.authorName?.trim() || null } : {}),
  };
}

/** Turns a stored image key into the URL this request's caller can load. */
type ImageUrlFor = (key: string) => string;

/**
 * Every thread of one player, newest activity first: each feedback they sent
 * (with the messages about it) and, when the team has written to them, the
 * direct conversation.
 */
export async function loadMyThreads(
  db: DbClient,
  userId: string,
  imageUrl: ImageUrlFor,
  threadId?: string,
): Promise<MyFeedbackThread[]> {
  const [feedbackRows, messageRows] = await Promise.all([
    db
      .select({
        id: feedback.id,
        body: feedback.body,
        createdAt: feedback.createdAt,
        imageKeys: feedback.imageKeys,
      })
      .from(feedback)
      .where(
        and(
          eq(feedback.userId, userId),
          threadId === DIRECT_THREAD_ID
            ? sql`false`
            : threadId
              ? eq(feedback.id, threadId)
              : undefined,
        ),
      )
      .orderBy(
        desc(
          sql`coalesce((select max(created_at) from player_messages where feedback_id=${feedback.id}),${feedback.createdAt})`,
        ),
        desc(feedback.id),
      )
      .limit(MY_THREADS_LIMIT),
    db
      .select(messageColumns)
      .from(playerMessages)
      .leftJoin(author, eq(author.id, playerMessages.authorId))
      .where(
        and(
          eq(playerMessages.userId, userId),
          threadId === DIRECT_THREAD_ID
            ? isNull(playerMessages.feedbackId)
            : threadId
              ? eq(playerMessages.feedbackId, threadId)
              : undefined,
        ),
      )
      .orderBy(desc(playerMessages.createdAt), desc(playerMessages.id))
      .limit(MESSAGES_LIMIT),
  ]);

  const byThread = new Map<string, PlayerMessage[]>();
  // Read newest first so the limit keeps the newest; each thread is shown oldest first.
  for (const row of [...messageRows].reverse()) {
    const key = row.feedbackId ?? DIRECT_THREAD_ID;
    const list = byThread.get(key) ?? [];
    list.push(toMessage(row, imageUrl));
    byThread.set(key, list);
  }

  const threads: MyFeedbackThread[] = feedbackRows.map((row) => {
    const messages = byThread.get(row.id) ?? [];
    const createdAt = toIsoString(row.createdAt);
    return {
      id: row.id,
      feedback: {
        id: row.id,
        body: row.body,
        createdAt,
        images: (row.imageKeys ?? []).filter(isFeedbackImageKey).map(imageUrl),
      },
      messages,
      canReply: true,
      updatedAt: messages.at(-1)?.createdAt ?? createdAt,
    };
  });
  const direct = byThread.get(DIRECT_THREAD_ID) ?? [];
  const lastDirect = direct.at(-1);
  if (lastDirect) {
    threads.push({
      id: DIRECT_THREAD_ID,
      feedback: null,
      messages: direct,
      canReply: direct.some((m) => m.fromAdmin),
      updatedAt: lastDirect.createdAt,
    });
  }
  return threads.sort((a, b) =>
    a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id.localeCompare(b.id),
  );
}

export type PlayerReplyResult =
  | { ok: true; thread: MyFeedbackThread; feedbackId: string | null }
  | { ok: false; reason: "not_found" };

/**
 * The player answers in one of their threads. A feedback thread must be their
 * own feedback. Only a direct conversation requires a prior team message.
 */
export async function replyAsPlayer(
  db: DbClient,
  userId: string,
  input: z.infer<ReturnType<typeof playerReplySchema>>,
  imageUrl: ImageUrlFor,
): Promise<PlayerReplyResult> {
  const feedbackId = input.threadId === DIRECT_THREAD_ID ? null : input.threadId;
  if (feedbackId) {
    const [own] = await db
      .select({ id: feedback.id })
      .from(feedback)
      .where(and(eq(feedback.id, feedbackId), eq(feedback.userId, userId)))
      .limit(1);
    if (!own) return { ok: false, reason: "not_found" };
  } else {
    const [teamMessage] = await db
      .select({ id: playerMessages.id })
      .from(playerMessages)
      .where(
        and(
          eq(playerMessages.userId, userId),
          eq(playerMessages.fromAdmin, true),
          isNull(playerMessages.feedbackId),
        ),
      )
      .limit(1);
    if (!teamMessage) return { ok: false, reason: "not_found" };
  }

  await db.transaction(async (tx) => {
    // Further messages in an unanswered thread must not reset its clock.
    if (feedbackId)
      await tx
        .update(feedback)
        .set({
          inboxState: "open",
          waitingSince: sql`case when inbox_state='open' then coalesce(waiting_since,created_at) else now() end`,
          inboxRevision: sql`inbox_revision+1`,
        })
        .where(eq(feedback.id, feedbackId));
    await tx.insert(playerMessages).values({
      userId,
      feedbackId,
      authorId: userId,
      fromAdmin: false,
      imageKeys: feedbackId ? input.imageKeys : [],
      body: input.body,
    });
  });
  const threads = await loadMyThreads(db, userId, imageUrl, input.threadId);
  const thread = threads.find((t) => t.id === input.threadId);
  if (!thread) throw new Error("reply thread vanished after insert");
  return { ok: true, thread, feedbackId };
}

function pushBody(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > PUSH_BODY_MAX ? `${oneLine.slice(0, PUSH_BODY_MAX - 1)}…` : oneLine;
}

/** The app path a team message opens: its thread on the player's feedback page. */
function threadPath(feedbackId: string | null): string {
  return `/feedback?thread=${feedbackId ?? DIRECT_THREAD_ID}`;
}

/** The push for one team message to one device: same copy and link for every sender. */
function teamPush(userId: string, feedbackId: string | null, body: string, to: string) {
  return {
    recipientId: userId,
    to,
    title: feedbackId ? `${TEAM_DISPLAY_NAME} replied to your feedback` : TEAM_DISPLAY_NAME,
    body: pushBody(body || IMAGE_ONLY_PREVIEW),
    data: { kind: "team_message", feedbackId, url: `highscore://${threadPath(feedbackId)}` },
    sound: "default" as const,
  };
}

/**
 * Store a team message to `userId` and push it to their devices. Callers have
 * gated on the real admin, validated the body and run the content filter.
 * A feedback reply must name feedback that player sent (the caller checks).
 */
export async function sendTeamMessage(
  db: DbClient,
  input: {
    adminId: string;
    userId: string;
    feedbackId: string | null;
    body: string;
    imageKeys?: string[];
  },
  opts: {
    imageUrl?: ImageUrlFor;
    fetchFn?: typeof fetch;
    beforeInsert?: (tx: DbClient) => Promise<void>;
  } = {},
): Promise<{ message: PlayerMessage; delivery: TeamMessageDelivery }> {
  // Keep the inbox transition, release receipt and actual message atomic.
  // Push runs after commit, never while holding a lock.
  const [row] = await db.transaction(async (tx) => {
    await opts.beforeInsert?.(tx);
    return tx
      .insert(playerMessages)
      .values({
        userId: input.userId,
        feedbackId: input.feedbackId,
        authorId: input.adminId,
        imageKeys: input.feedbackId ? (input.imageKeys ?? []) : [],
        fromAdmin: true,
        body: input.body,
      })
      .returning(insertedColumns);
  });
  if (!row) throw new Error("team message insert returned no row");
  const [admin] = await db
    .select({ displayName: users.displayName })
    .from(users)
    .where(eq(users.id, input.adminId))
    .limit(1);
  const message = toMessage({ ...row, authorName: admin?.displayName ?? null }, opts.imageUrl);

  const tokens = await db
    .select({ token: pushTokens.expoPushToken })
    .from(pushTokens)
    .where(eq(pushTokens.userId, input.userId));
  let pushed = false;
  if (tokens.length > 0) {
    try {
      const result = await sendExpoPushMessages(
        tokens.map(({ token }) => teamPush(input.userId, input.feedbackId, input.body, token)),
        { category: "admin_message", db, fetchFn: opts.fetchFn },
      );
      pushed = result.sent > 0;
    } catch (error) {
      // Only a token prune can throw; the message is stored and in the inbox.
      logger.error("team message push failed", { error, messageId: message.id });
    }
    if (pushed) {
      await db
        .update(playerMessages)
        .set({ pushed: true })
        .where(eq(playerMessages.id, message.id));
    }
  }
  return { message, delivery: { devices: tokens.length, pushed } };
}

// --- Fix notices: one approved message to many feedback threads ---------------

/** Most reports one fix notice may answer. */
export const FIX_NOTICE_MAX_RECIPIENTS = MAX_REPORTS;

export type FixNotice = { id: string; userId: string; feedbackId: string };

/**
 * Store one private team message per recipient, each in that recipient's own
 * feedback thread, inside the caller's transaction. Sends nothing: call
 * `pushFixNotices` with the result after the transaction commits.
 *
 * The caller has gated on the real admin, picked the reports by hand,
 * validated and content-filtered `body`, checked each feedback belongs to its
 * `userId`, and de-duplicated. A repeated feedback id or more than
 * `FIX_NOTICE_MAX_RECIPIENTS` recipients throws (rolling the transaction
 * back) rather than storing a doubled or unbounded send. Returns one row per
 * recipient, in input order.
 */
export async function storeFixNotices(
  tx: DbClient,
  input: { adminId: string; body: string; recipients: { userId: string; feedbackId: string }[] },
): Promise<FixNotice[]> {
  const { recipients } = input;
  if (recipients.length === 0) return [];
  if (recipients.length > FIX_NOTICE_MAX_RECIPIENTS)
    throw new Error(
      `fix notice has ${recipients.length} recipients; at most ${FIX_NOTICE_MAX_RECIPIENTS}`,
    );
  if (new Set(recipients.map((r) => r.feedbackId)).size !== recipients.length)
    throw new Error("fix notice recipients repeat a feedback id");

  const rows = await tx
    .insert(playerMessages)
    .values(
      recipients.map((r) => ({
        userId: r.userId,
        feedbackId: r.feedbackId,
        authorId: input.adminId,
        fromAdmin: true,
        body: input.body,
      })),
    )
    .returning({
      id: playerMessages.id,
      userId: playerMessages.userId,
      feedbackId: playerMessages.feedbackId,
    });
  // RETURNING order is not promised; give rows back in the caller's order.
  const byFeedback = new Map(rows.map((row) => [row.feedbackId, row]));
  return recipients.map((r) => {
    const row = byFeedback.get(r.feedbackId);
    if (!row || row.userId !== r.userId) throw new Error("fix notice insert lost a row");
    return { id: row.id, userId: row.userId, feedbackId: r.feedbackId };
  });
}

/**
 * Push stored fix notices to every device of each recipient, after commit.
 * Same title, body and thread link as an ordinary feedback reply; one Expo
 * batch for all of them. Sets `pushed` on each message Expo took for at least
 * one device. Best effort: never throws, logs failures, and leaves `pushed`
 * false where nothing is known to have gone.
 */
export async function pushFixNotices(
  db: DbClient,
  messages: FixNotice[],
  body: string,
): Promise<void> {
  if (messages.length === 0) return;
  try {
    const userIds = [...new Set(messages.map((m) => m.userId))];
    const tokens = await db
      .select({ userId: pushTokens.userId, token: pushTokens.expoPushToken })
      .from(pushTokens)
      .where(inArray(pushTokens.userId, userIds));
    const tokensByUser = new Map<string, string[]>();
    for (const { userId, token } of tokens) {
      const list = tokensByUser.get(userId) ?? [];
      list.push(token);
      tokensByUser.set(userId, list);
    }
    // One push per (message, device); `owners[i]` is the message the i-th push carries.
    const owners: string[] = [];
    const pushes = messages.flatMap((m) =>
      (tokensByUser.get(m.userId) ?? []).map((to) => {
        owners.push(m.id);
        return teamPush(m.userId, m.feedbackId, body, to);
      }),
    );
    if (pushes.length === 0) return;

    let pushedIds: string[] = [];
    try {
      const result = await sendExpoPushMessages(pushes, { category: "admin_message", db });
      // Outcomes are aligned with the input array.
      pushedIds = [
        ...new Set(
          result.outcomes.flatMap((o, i) => (o.status === "ok" && owners[i] ? [owners[i]] : [])),
        ),
      ];
    } catch (error) {
      // Only a token prune can throw; the messages are stored and in the inbox.
      logger.error("fix notice push failed", { error, messages: messages.length });
    }
    if (pushedIds.length > 0)
      await db
        .update(playerMessages)
        .set({ pushed: true })
        .where(inArray(playerMessages.id, pushedIds));
  } catch (error) {
    logger.error("fix notice delivery failed", { error, messages: messages.length });
  }
}

/** The feedback thread's messages for each of `feedbackIds`, oldest first. */
export async function loadFeedbackThreads(
  db: DbClient,
  feedbackIds: string[],
  imageUrl: ImageUrlFor,
): Promise<Map<string, PlayerMessage[]>> {
  const out = new Map<string, PlayerMessage[]>();
  if (feedbackIds.length === 0) return out;
  const rows = await db
    .select(messageColumns)
    .from(playerMessages)
    .leftJoin(author, eq(author.id, playerMessages.authorId))
    .where(inArray(playerMessages.feedbackId, feedbackIds))
    .orderBy(asc(playerMessages.createdAt), asc(playerMessages.id));
  for (const row of rows) {
    if (!row.feedbackId) continue;
    const list = out.get(row.feedbackId) ?? [];
    list.push(toMessage(row, imageUrl));
    out.set(row.feedbackId, list);
  }
  return out;
}

/** Who sent a feedback row; null when it does not exist. */
export async function feedbackSender(db: DbClient, feedbackId: string): Promise<string | null> {
  const [row] = await db
    .select({ userId: feedback.userId })
    .from(feedback)
    .where(eq(feedback.id, feedbackId))
    .limit(1);
  return row?.userId ?? null;
}

// --- Admin: direct conversations ----------------------------------------------

type UserRow = {
  id: string;
  displayName: string | null;
  email: string | null;
  devices: number | string;
};

const devicesSql = sql<number>`(SELECT count(*)::int FROM push_tokens pt WHERE pt.user_id = u.id)`;

function toUser(row: UserRow): AdminMessageUser {
  return {
    id: row.id,
    displayName: row.displayName,
    email: row.email,
    devices: Number(row.devices),
  };
}

/** Escape LIKE wildcards so a search for `50%` matches literally. */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/** Players to write to: a name or email search, 20 at most, with their device count. */
export async function searchMessageUsers(db: DbClient, q: string | undefined) {
  const query = q?.trim();
  if (!query) return [];
  const rows = await executeRows<UserRow>(
    db,
    sql`SELECT u.id, u.display_name AS "displayName", u.email, ${devicesSql} AS devices
      FROM users u
      WHERE u.display_name ILIKE ${likePattern(query)} OR u.email ILIKE ${likePattern(query)}
      ORDER BY lower(coalesce(u.display_name, u.email, '')), u.id
      LIMIT 20`,
  );
  return rows.map(toUser);
}

/** Every direct conversation, newest activity first (100 at most). */
export async function listAdminConversations(db: DbClient): Promise<AdminConversationSummary[]> {
  const rows = await executeRows<
    UserRow & {
      messageId: string;
      fromAdmin: boolean;
      body: string;
      createdAt: Date | string;
      authorName: string | null;
    }
  >(
    db,
    sql`SELECT * FROM (
        SELECT DISTINCT ON (m.user_id)
          u.id, u.display_name AS "displayName", u.email, ${devicesSql} AS devices,
          m.id AS "messageId", m.from_admin AS "fromAdmin", m.body, m.created_at AS "createdAt",
          a.display_name AS "authorName"
        FROM player_messages m
        JOIN users u ON u.id = m.user_id
        LEFT JOIN users a ON a.id = m.author_id
        WHERE m.feedback_id IS NULL
        ORDER BY m.user_id, m.created_at DESC, m.id DESC
      ) latest
      ORDER BY "createdAt" DESC, id
      LIMIT 100`,
  );
  return rows.map((row) => ({
    user: toUser(row),
    lastMessage: toMessage({
      id: row.messageId,
      feedbackId: null,
      fromAdmin: row.fromAdmin,
      body: row.body,
      createdAt: row.createdAt,
      authorName: row.authorName,
    }),
  }));
}

/** One player's direct conversation; null when the player does not exist. */
export async function loadAdminConversation(
  db: DbClient,
  userId: string,
): Promise<AdminConversationResponse | null> {
  const [userRow] = await executeRows<UserRow>(
    db,
    sql`SELECT u.id, u.display_name AS "displayName", u.email, ${devicesSql} AS devices
      FROM users u WHERE u.id = ${userId}::uuid`,
  );
  if (!userRow) return null;
  const rows = await db
    .select(messageColumns)
    .from(playerMessages)
    .leftJoin(author, eq(author.id, playerMessages.authorId))
    .where(and(eq(playerMessages.userId, userId), isNull(playerMessages.feedbackId)))
    .orderBy(desc(playerMessages.createdAt), desc(playerMessages.id))
    .limit(MESSAGES_LIMIT);
  return { user: toUser(userRow), messages: rows.reverse().map((row) => toMessage(row)) };
}
