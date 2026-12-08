// Friend-graph pushes: a fresh directed friend request
// (`POST /v1/friends/requests`), a request accepted (pokes v2: the requester
// hears "X accepted your friend request"), and someone joining through a
// challenge link (the challenger hears "X joined through your … challenge").
// Delivery goes through the shared `sendExpoPushMessages` (chunking, tickets,
// `DeviceNotRegistered` pruning, `EXPO_PUSH_URL`; a local stage only ever posts
// to the loopback recorder). Best-effort: every sender here never throws and
// caps the Expo round-trip, so a push problem can't fail or stall the request.
// All three log under the `friend_request` delivery category.

import { eq } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { pushTokens, users } from "../db/schema.js";
import { type ExpoPushMessage, sendExpoPushMessages } from "./expoPush.js";
import { logger } from "./logger.js";
import { pokesV2Enabled } from "./pokesV2.js";
import type { DbClient } from "./sql.js";

/** Upper bound on the Expo request so a slow push can't hold the response. */
const FRIEND_PUSH_TIMEOUT_MS = 3000;

/**
 * Where the friend-request push opens: the pending requests. For a recipient
 * pokes v2 is on for, that is the You page; everyone else still has them on
 * the old Friends screen.
 */
const FRIEND_REQUESTS_URL_V2 = "highscore:///profile";
const FRIEND_REQUESTS_URL_V1 = "highscore:///friends";

/** A HighScore profile deep link (`app/friends/[userId]`). */
function profileDeepLink(userId: string): string {
  return `highscore:///friends/${userId}`;
}

type PushUser = { id: string; displayName: string | null };
type PushRecipient = { email: string | null };
type PushCopy = Pick<ExpoPushMessage, "title" | "body" | "data">;

function toMessages(copy: PushCopy, tokens: string[]): ExpoPushMessage[] {
  return tokens.map((to) => ({ to, ...copy, sound: "default" }));
}

/** One message per registered device of the request's recipient. */
export function buildFriendRequestPushMessages(
  inviter: PushUser,
  tokens: string[],
  recipient: PushRecipient,
): ExpoPushMessage[] {
  const url = pokesV2Enabled(recipient) ? FRIEND_REQUESTS_URL_V2 : FRIEND_REQUESTS_URL_V1;
  const name = inviter.displayName?.trim() || "Someone";
  return toMessages(
    {
      title: "New friend request",
      body: `${name} wants to be friends on HighScore`,
      data: { kind: "friend_request", userId: inviter.id, url },
    },
    tokens,
  );
}

/** To the person who asked: their directed request was accepted. */
export function buildFriendAcceptedPushMessages(
  accepter: PushUser,
  tokens: string[],
): ExpoPushMessage[] {
  const name = accepter.displayName?.trim() || "A friend";
  return toMessages(
    {
      title: `${name} accepted your friend request`,
      body: "See what they play",
      data: { kind: "friend_accepted", userId: accepter.id, url: profileDeepLink(accepter.id) },
    },
    tokens,
  );
}

/** To a challenger: someone became their friend through the challenge link. */
export function buildLinkJoinedPushMessages(
  joiner: PushUser,
  game: { id: string; title: string },
  tokens: string[],
): ExpoPushMessage[] {
  const name = joiner.displayName?.trim() || "A friend";
  return toMessages(
    {
      title: `${name} joined through your ${game.title} challenge`,
      body: "You're friends now",
      data: {
        kind: "link_joined",
        userId: joiner.id,
        gameId: game.id,
        url: profileDeepLink(joiner.id),
      },
    },
    tokens,
  );
}

interface PushOpts {
  db?: DbClient;
  fetchFn?: typeof fetch;
}

/**
 * Look up `aboutUserId`'s name and `recipientId`'s devices, build, send.
 * Resolves true when Expo took at least one message. Never throws: every
 * failure is one `<what> push failed` log line.
 */
async function sendFriendGraphPush(
  what: string,
  aboutUserId: string,
  recipientId: string,
  build: (about: PushUser, tokens: string[], recipient: PushRecipient) => ExpoPushMessage[],
  opts: PushOpts,
): Promise<boolean> {
  try {
    const db = opts.db ?? getDb();
    const [aboutRows, tokenRows, recipientRows] = await Promise.all([
      db
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(eq(users.id, aboutUserId))
        .limit(1),
      db
        .select({ token: pushTokens.expoPushToken })
        .from(pushTokens)
        .where(eq(pushTokens.userId, recipientId))
        .orderBy(pushTokens.expoPushToken),
      db.select({ email: users.email }).from(users).where(eq(users.id, recipientId)).limit(1),
    ]);
    if (tokenRows.length === 0) return false;
    const about = aboutRows[0] ?? { id: aboutUserId, displayName: null };
    const messages = build(
      about,
      tokenRows.map((row) => row.token),
      recipientRows[0] ?? { email: null },
    );
    const delivery = await sendExpoPushMessages(
      messages.map((message) => ({ ...message, recipientId })),
      {
        category: "friend_request",
        db,
        fetchFn: opts.fetchFn,
        timeoutMs: FRIEND_PUSH_TIMEOUT_MS,
        onChunkError: (error, chunkIndex, tokenCount) =>
          logger.error(`${what} push chunk failed`, {
            error,
            chunk_index: chunkIndex,
            token_count: tokenCount,
          }),
      },
    );
    logger.info(`${what} push sent`, {
      target_id: recipientId,
      tokens: messages.length,
      sent: delivery.sent,
      failed: delivery.failed,
      pruned: delivery.prunedTokens.length,
    });
    return delivery.sent > 0;
  } catch (error) {
    logger.error(`${what} push failed`, { error, target_id: recipientId });
    return false;
  }
}

export function sendFriendRequestPush(
  inviterId: string,
  targetId: string,
  opts: PushOpts = {},
): Promise<boolean> {
  return sendFriendGraphPush(
    "friend request",
    inviterId,
    targetId,
    buildFriendRequestPushMessages,
    opts,
  );
}

/** `accepterId` accepted the request `requesterId` sent. */
export function sendFriendAcceptedPush(
  accepterId: string,
  requesterId: string,
  opts: PushOpts = {},
): Promise<boolean> {
  return sendFriendGraphPush(
    "friend accepted",
    accepterId,
    requesterId,
    buildFriendAcceptedPushMessages,
    opts,
  );
}

/** `joinerId` became `challengerId`'s friend through their challenge link for `game`. */
export function sendLinkJoinedPush(
  joinerId: string,
  challengerId: string,
  game: { id: string; title: string },
  opts: PushOpts = {},
): Promise<boolean> {
  return sendFriendGraphPush(
    "link joined",
    joinerId,
    challengerId,
    (joiner, tokens) => buildLinkJoinedPushMessages(joiner, game, tokens),
    opts,
  );
}
