// Directed friend requests (`friend_requests` rows with `invitee_id` set):
// the rules shared by `POST /v1/friends/requests`, accepting one, and the
// paths that now fall back to "send an ordinary request" (a challenge link
// past its limits; play and invite links once `POKES_V2_PUBLIC` is on).
//
// A friendship formed from a request records `source = 'request'` and
// `requested_by` = whoever asked first, and the person who asked gets the
// "accepted your friend request" push (best effort, never blocks the accept).

import { and, eq, or } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { friendRequests } from "../db/schema.js";
import { sendFriendAcceptedPush, sendFriendRequestPush } from "./friendRequestPush.js";
import { addFriendship, friendshipEdge } from "./friends.js";
import { logger } from "./logger.js";
import { notifyFriendRequestSent } from "./opsNotifications.js";
import type { DbClient } from "./sql.js";

/**
 * Drop every pending directed request between two users (both directions).
 * Used by accept (the request is consumed), deny/cancel (silent delete —
 * re-requesting is allowed), the cross-request auto-accept, and every link
 * path that forms the friendship (it satisfies any request either way).
 */
export async function deletePendingBetween(
  a: string,
  b: string,
  db: DbClient = getDb(),
): Promise<void> {
  await db
    .delete(friendRequests)
    .where(
      and(
        eq(friendRequests.status, "pending"),
        or(
          and(eq(friendRequests.inviterId, a), eq(friendRequests.inviteeId, b)),
          and(eq(friendRequests.inviterId, b), eq(friendRequests.inviteeId, a)),
        ),
      ),
    );
}

/** A pending directed request from `fromId` to `toId`, if any. */
export async function hasPendingRequest(fromId: string, toId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: friendRequests.id })
    .from(friendRequests)
    .where(
      and(
        eq(friendRequests.inviterId, fromId),
        eq(friendRequests.inviteeId, toId),
        eq(friendRequests.status, "pending"),
      ),
    )
    .limit(1);
  return !!row;
}

/**
 * `requesterId` asked, `accepterId` said yes: form the edge (source
 * `request`), consume the pending rows, tell the requester. Returns the edge.
 */
export async function formFriendshipFromRequest(
  requesterId: string,
  accepterId: string,
): Promise<{ createdAt: Date } | undefined> {
  const created = await addFriendship(requesterId, accepterId, accepterId, {
    requestedBy: requesterId,
    source: "request",
  });
  await deletePendingBetween(requesterId, accepterId);
  if (created) await sendFriendAcceptedPush(accepterId, requesterId);
  return friendshipEdge(requesterId, accepterId);
}

export type DirectedRequestResult =
  | { status: "accepted"; friendsSince: Date }
  | { status: "pending"; requestedAt: Date };

/**
 * Send a directed request from `senderId` to `targetId`, the ordinary way.
 * Idempotent and convergent: already friends → `accepted`; a pending request
 * the other way auto-accepts (both wanted it; the target asked first); a
 * duplicate send no-ops on the partial unique index and stays `pending`
 * without a second push. Callers check blocks and self first.
 */
export async function sendDirectedRequest(
  senderId: string,
  targetId: string,
): Promise<DirectedRequestResult> {
  const existing = await friendshipEdge(senderId, targetId);
  if (existing) return { status: "accepted", friendsSince: existing.createdAt };

  if (await hasPendingRequest(targetId, senderId)) {
    const edge = await formFriendshipFromRequest(targetId, senderId);
    if (!edge) throw new Error("friendship lookup failed");
    return { status: "accepted", friendsSince: edge.createdAt };
  }

  const db = getDb();
  const inserted = await db
    .insert(friendRequests)
    .values({ inviterId: senderId, inviteeId: targetId })
    .onConflictDoNothing()
    .returning({ createdAt: friendRequests.createdAt });
  // Only push when a fresh pending row was actually created: a duplicate send
  // no-ops on the partial unique index and shouldn't re-notify. The push
  // swallows its own failures.
  if (inserted[0]) {
    logger.info("friend request sent", { userId: senderId, targetId });
    const pushed = await sendFriendRequestPush(senderId, targetId);
    await notifyFriendRequestSent(senderId, targetId, pushed);
    return { status: "pending", requestedAt: inserted[0].createdAt };
  }
  const [row] = await db
    .select({ createdAt: friendRequests.createdAt })
    .from(friendRequests)
    .where(
      and(
        eq(friendRequests.inviterId, senderId),
        eq(friendRequests.inviteeId, targetId),
        eq(friendRequests.status, "pending"),
      ),
    )
    .limit(1);
  return { status: "pending", requestedAt: row?.createdAt ?? new Date() };
}
