/** Recover a friend-invite route after a sign-in or onboarding round trip. */
export const PENDING_FRIEND_INVITE_TOKEN_KEY = "workshop.pending-friend-invite-token";

/** Recover a game-share resolver route after a sign-in or onboarding round trip. */
export const PENDING_GAME_SHARE_TOKEN_KEY = "workshop.pending-game-share-token";

/** Recover a challenge link (`/c/:token`) after a sign-in or onboarding round trip. */
export const PENDING_CHALLENGE_LINK_TOKEN_KEY = "highscore.pending-challenge-link-token";

/**
 * Every pending-link stash. Leaving an account clears them all: a stale one
 * (the friend invite outranks the rest) would send the next sign-in to a link
 * the previous account opened.
 */
export const PENDING_LINK_STASH_KEYS = [
  PENDING_FRIEND_INVITE_TOKEN_KEY,
  PENDING_CHALLENGE_LINK_TOKEN_KEY,
  PENDING_GAME_SHARE_TOKEN_KEY,
] as const;

/** The stash keys a link landing clears when it stashes its own: the link opened last wins. */
export const OTHER_LINK_STASH_KEYS = {
  challenge: [PENDING_FRIEND_INVITE_TOKEN_KEY, PENDING_GAME_SHARE_TOKEN_KEY],
  oldLink: [PENDING_CHALLENGE_LINK_TOKEN_KEY],
} as const;

/** A challenge-link account younger than this lands on the new-account form of the landing. */
const NEW_ACCOUNT_MS = 60 * 60 * 1000;

/**
 * Where `AuthGate` sends someone right after sign-in or the display-name step.
 * Each landing clears the other stashes when it stashes its own, so normally
 * at most one is set; if several are, the order is the signup-attribution
 * order (friend invite > challenge link > play link). A challenge link opened
 * by an account that was created within the hour gets `?new=1`: the landing's
 * new-account form (docs/highscore-pokes-v2.md → "The new-account flow").
 */
export function pendingLinkRoute(
  stash: { friendInvite: string | null; challenge: string | null; gameShare: string | null },
  account: { createdAt: string | null | undefined; now: number },
): string {
  const clean = (token: string | null) => (token?.trim() ? token.trim() : null);
  const friend = clean(stash.friendInvite);
  if (friend) return `/friends/accept/${encodeURIComponent(friend)}`;
  const challenge = clean(stash.challenge);
  if (challenge) {
    const fresh = isNewAccount(account.createdAt, account.now);
    return `/c/${encodeURIComponent(challenge)}${fresh ? "?new=1" : ""}`;
  }
  const game = clean(stash.gameShare);
  if (game) return `/g/${encodeURIComponent(game)}`;
  return "/";
}

/** True for an account created less than an hour before `now` (unparseable = not new). */
export function isNewAccount(createdAt: string | null | undefined, now: number): boolean {
  if (!createdAt) return false;
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return false;
  return now - created < NEW_ACCOUNT_MS;
}
