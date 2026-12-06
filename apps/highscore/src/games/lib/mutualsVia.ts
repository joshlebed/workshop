// Pure helpers for the post-accept people step (no RN imports so vitest can
// load them).

import type { MutualSummary } from "@workshop/shared/friends";

/**
 * The new friend's friends that the mutuals feed (`GET /v1/friends/mutuals`,
 * friends-of-friends ranked by connections) vouches through *this* friend,
 * in feed order. The viewer may or may not know them.
 */
export function mutualsVia(mutuals: readonly MutualSummary[], friendId: string): MutualSummary[] {
  return mutuals.filter((m) => m.mutualFriends.some((f) => f.userId === friendId));
}

/**
 * The line under a person on that step: which of the viewer's *other* friends
 * they are also friends with. Null when the new friend is the only link, since
 * the page already says whose friends these are.
 */
export function alsoFriendsWithLine(
  person: Pick<MutualSummary, "mutualFriends">,
  friendId: string,
): string | null {
  const names = person.mutualFriends
    .filter((f) => f.userId !== friendId)
    .map((f) => f.displayName?.trim() || "someone you know");
  const [first, second] = names;
  if (!first) return null;
  if (!second) return `Also friends with ${first}`;
  if (names.length === 2) return `Also friends with ${first} and ${second}`;
  return `Also friends with ${first}, ${second} and ${names.length - 2} more`;
}
