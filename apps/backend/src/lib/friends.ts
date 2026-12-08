// Friend graph helpers (spec §3.4/§3.6, G2a). The `friendships` table stores
// one row per unordered pair, canonically `user_low < user_high` — this
// module is the only writer, so the invariant lives here, not in a CHECK.

import type { FriendshipSource } from "@workshop/shared/challengeLinks";
import { and, eq, inArray, or } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { friendships } from "../db/schema.js";
import { recordFriendMilestones } from "./milestones.js";
import type { DbClient } from "./sql.js";

/**
 * Who asked for a friendship and how it formed (`friendships.requested_by` /
 * `source`, pokes v2). Every path that forms one says so: `request` with
 * `requestedBy` = whoever asked first, or a link kind with `requestedBy` =
 * the person who tapped Add on it.
 */
export interface FriendshipOrigin {
  requestedBy: string;
  source: FriendshipSource;
}

/** Order a pair canonically (`user_low < user_high`). Throws on self-pairs. */
function canonicalPair(a: string, b: string): { userLow: string; userHigh: string } {
  if (a === b) throw new Error("cannot friend yourself");
  return a < b ? { userLow: a, userHigh: b } : { userLow: b, userHigh: a };
}

/**
 * All friend ids of `userId` — one query over both columns. The OR is
 * indexed on both sides: the PK covers `user_low`, `friendships_high_idx`
 * covers `user_high`.
 */
export async function friendsOf(userId: string): Promise<string[]> {
  const db = getDb();
  const rows = await db
    .select({ userLow: friendships.userLow, userHigh: friendships.userHigh })
    .from(friendships)
    .where(or(eq(friendships.userLow, userId), eq(friendships.userHigh, userId)));
  return rows.map((r) => (r.userLow === userId ? r.userHigh : r.userLow));
}

/**
 * The bare edge insert, idempotent and canonical. Returns `true` when a new
 * edge was created. Writes no milestones, so it is safe inside a transaction
 * (a failed milestone statement would abort it); callers that use it directly
 * call `recordFriendMilestones` after the commit.
 */
export async function insertFriendshipEdge(
  db: DbClient,
  a: string,
  b: string,
  origin: FriendshipOrigin,
): Promise<boolean> {
  const pair = canonicalPair(a, b);
  const inserted = await db
    .insert(friendships)
    .values({ ...pair, requestedBy: origin.requestedBy, source: origin.source })
    .onConflictDoNothing()
    .returning({ userLow: friendships.userLow });
  return inserted.length > 0;
}

/**
 * Idempotent symmetric insert — always stores the canonical orientation, so
 * `addFriendship(a, b)` and `addFriendship(b, a)` land on the same row.
 * Returns `true` when a new edge was created, `false` when the pair was
 * already friends (lets callers ping ops only on genuinely-new friendships).
 * A new edge records both people's first / second-friend milestones;
 * `actorId` is whoever's request formed it (their client goes on the row).
 */
export async function addFriendship(
  a: string,
  b: string,
  actorId: string | null,
  origin: FriendshipOrigin,
): Promise<boolean> {
  if (!(await insertFriendshipEdge(getDb(), a, b, origin))) return false;
  await recordFriendMilestones(a, b, actorId);
  return true;
}

/** The `friendships` edge between two users, or undefined. */
export async function friendshipEdge(
  a: string,
  b: string,
  db: DbClient = getDb(),
): Promise<{ createdAt: Date } | undefined> {
  const pair = canonicalPair(a, b);
  const [edge] = await db
    .select({ createdAt: friendships.createdAt })
    .from(friendships)
    .where(and(eq(friendships.userLow, pair.userLow), eq(friendships.userHigh, pair.userHigh)))
    .limit(1);
  return edge;
}

/** Remove the edge between two users (no-op when it doesn't exist). */
export async function removeFriendship(a: string, b: string): Promise<void> {
  if (a === b) return;
  const pair = canonicalPair(a, b);
  await getDb()
    .delete(friendships)
    .where(and(eq(friendships.userLow, pair.userLow), eq(friendships.userHigh, pair.userHigh)));
}

/**
 * Friends of my friends who aren't me and aren't already my friends — the
 * "people you may know" candidate set. Blocked users (either direction) are
 * dropped. Pure graph walk; callers that need names or mutual counts join
 * `users` themselves (see `GET /v1/friends/mutuals`).
 */
export async function friendsOfFriends(
  userId: string,
  myFriends: string[],
  blocked: Set<string>,
): Promise<Set<string>> {
  if (myFriends.length === 0) return new Set();
  const friendSet = new Set(myFriends);
  const edges = await getDb()
    .select({ userLow: friendships.userLow, userHigh: friendships.userHigh })
    .from(friendships)
    .where(or(inArray(friendships.userLow, myFriends), inArray(friendships.userHigh, myFriends)));
  const candidates = new Set<string>();
  for (const e of edges) {
    for (const [mine, other] of [
      [e.userLow, e.userHigh],
      [e.userHigh, e.userLow],
    ] as const) {
      if (!friendSet.has(mine)) continue;
      if (other === userId || friendSet.has(other) || blocked.has(other)) continue;
      candidates.add(other);
    }
  }
  return candidates;
}
