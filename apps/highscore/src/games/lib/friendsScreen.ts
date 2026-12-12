import type { FriendRequestSummary, FriendSummary, MutualSummary } from "@workshop/shared/friends";

/**
 * The Friends screen is one virtualized list (Dec 2026: rendering every row
 * at once fetched every friend's and suggestion's picture on open, 80 at once
 * for the operator). These are its rows, in order; the screen draws each kind.
 */
export type FriendsScreenRow =
  | { kind: "label"; key: string; text: string; testID?: string }
  | { kind: "request"; key: string; person: FriendRequestSummary }
  | { kind: "friend"; key: string; person: FriendSummary }
  | { kind: "mutual"; key: string; person: MutualSummary }
  /** Loading, error or empty state of the friends section. */
  | { kind: "friendsState"; key: string }
  /** "Couldn't load friend requests" above the suggestions. */
  | { kind: "requestsNotice"; key: string };

export function friendsScreenRows({
  inbound,
  friends,
  friendsSettled,
  mutuals,
  showRequests,
  showRequestsNotice,
}: {
  inbound: FriendRequestSummary[];
  friends: FriendSummary[];
  /** False while the friends read is pending or failed: one state row stands in. */
  friendsSettled: boolean;
  mutuals: MutualSummary[];
  /** Pokes v2 keeps incoming requests on the Profile page instead. */
  showRequests: boolean;
  showRequestsNotice: boolean;
}): FriendsScreenRow[] {
  const rows: FriendsScreenRow[] = [];
  if (showRequests && inbound.length > 0) {
    rows.push({
      kind: "label",
      key: "label-requests",
      text: inbound.length === 1 ? "1 friend request" : `${inbound.length} friend requests`,
      testID: "friend-requests-section",
    });
    for (const person of inbound)
      rows.push({ kind: "request", key: `request-${person.userId}`, person });
  }
  if (!friendsSettled || friends.length === 0) {
    rows.push({ kind: "friendsState", key: "friends-state" });
  } else {
    rows.push({
      kind: "label",
      key: "label-friends",
      text: friends.length === 1 ? "1 friend" : `${friends.length} friends`,
    });
    for (const person of friends)
      rows.push({ kind: "friend", key: `friend-${person.userId}`, person });
  }
  // Inbound requesters are in the Requests section; don't repeat them below.
  const inboundIds = new Set(inbound.map((r) => r.userId));
  const suggestions = mutuals.filter((m) => !inboundIds.has(m.userId));
  if (suggestions.length > 0) {
    rows.push({
      kind: "label",
      key: "label-mutuals",
      text: "People you may know",
      testID: "friend-mutuals-section",
    });
    if (showRequestsNotice) rows.push({ kind: "requestsNotice", key: "requests-notice" });
    for (const person of suggestions)
      rows.push({ kind: "mutual", key: `mutual-${person.userId}`, person });
  }
  return rows;
}

/**
 * Adds the keys of rows now on screen to the set of rows whose picture may
 * load. Rows stay in it once seen, so scrolling back never drops a picture.
 * Returns `seen` itself when nothing is new, so state doesn't change.
 */
export function addSeenRows(
  seen: ReadonlySet<string>,
  visible: Iterable<string>,
): ReadonlySet<string> {
  let next: Set<string> | null = null;
  for (const key of visible) {
    if (seen.has(key) || next?.has(key)) continue;
    next ??= new Set(seen);
    next.add(key);
  }
  return next ?? seen;
}
