import { and, count, eq, or } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { challengeLinkJoins, challengeLinks, friendInviteJoins } from "../db/schema.js";
import { isInstant } from "./challengeLinks.js";
import type { DbClient } from "./sql.js";

/** Also consulted by challenge links: switching link kinds must not bypass removal. */
export async function previouslyJoinedInvite(
  inviterId: string,
  userId: string,
  db: DbClient = getDb(),
) {
  const [prior] = await db
    .select({ token: friendInviteJoins.token })
    .from(friendInviteJoins)
    .where(
      and(
        eq(friendInviteJoins.inviterId, inviterId),
        eq(friendInviteJoins.userId, userId),
        eq(friendInviteJoins.friendshipCreated, true),
      ),
    )
    .limit(1);
  return !!prior;
}

export async function inviteIsInstant(
  invite: { token: string; inviterId: string; createdAt: Date; inviteIssuedAt: Date | null },
  userId?: string,
  db: DbClient = getDb(),
) {
  const [uses] = await db
    .select({ n: count() })
    .from(friendInviteJoins)
    .where(
      and(eq(friendInviteJoins.token, invite.token), eq(friendInviteJoins.friendshipCreated, true)),
    );
  if (!isInstant(invite.inviteIssuedAt ?? invite.createdAt, uses?.n ?? 0)) return false;
  if (!userId) return true;
  const [prior] = await db
    .select({ token: friendInviteJoins.token })
    .from(friendInviteJoins)
    .where(
      and(
        eq(friendInviteJoins.inviterId, invite.inviterId),
        eq(friendInviteJoins.userId, userId),
        or(
          eq(friendInviteJoins.token, invite.token),
          eq(friendInviteJoins.friendshipCreated, true),
        ),
      ),
    )
    .limit(1);
  if (prior) return false;
  const [challenge] = await db
    .select({ id: challengeLinkJoins.linkId })
    .from(challengeLinkJoins)
    .innerJoin(challengeLinks, eq(challengeLinks.id, challengeLinkJoins.linkId))
    .where(
      and(
        eq(challengeLinks.challengerId, invite.inviterId),
        eq(challengeLinkJoins.userId, userId),
        eq(challengeLinkJoins.friendshipCreated, true),
      ),
    )
    .limit(1);
  return !challenge;
}
