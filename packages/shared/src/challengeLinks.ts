// Challenge links (`/c/:token`, pokes v2) and friend-request news: shared
// types for `POST /v1/games/:id/challenge-link`, `GET /v1/challenge-links/:token`
// and `POST /v1/challenge-links/:token/join`. Types and pure constants only, so
// the client can import this subpath under Metro (no sibling value imports).
// Spec: docs/highscore-pokes-v2.md → "Challenge links".

import type { FriendSummary } from "./friends.js";
import type { Game } from "./games.js";

/**
 * How a friendship formed (`friendships.source`): a directed friend request
 * accepted (including two people requesting each other), a challenge link's
 * instant Add, the general invite link, or a play link's vouched Add. NULL on
 * rows from before pokes v2.
 */
export const FRIENDSHIP_SOURCES = [
  "request",
  "challenge_link",
  "invite_link",
  "play_link",
] as const;
export type FriendshipSource = (typeof FRIENDSHIP_SOURCES)[number];

/** `POST /v1/games/:id/challenge-link` — the caller's link for (game, day). */
export interface ChallengeLinkResponse {
  token: string;
  /** `https://highscore.live/c/<token>` (`http://localhost:8081/c/<token>` locally). */
  url: string;
  /**
   * The link's preview image as the link's page names it right now
   * (`/og/c/<token>.png?v=<cardVersion>`), so the app pre-warms the URL a
   * crawler will fetch. Optional: older servers omit it.
   */
  cardImageUrl?: string;
}

/** The challenger's score for the link's day, read live, while that day is current. */
export interface ChallengeLinkScore {
  /** Raw numeric value (seconds for a time game). */
  value: number;
  /** Server-formatted for display (`formatScoreValue`): `937`, `0:42`, `23h 00m`. */
  display: string;
}

/** Viewer-relative part of a resolve, present only for a signed-in viewer. */
export interface ChallengeLinkViewer {
  isSelf: boolean;
  isFriend: boolean;
  /** The game is in the viewer's My Games. */
  hasGame: boolean;
  /** The viewer has a pending friend request out to the challenger ("Requested"). */
  requestPending: boolean;
}

/** `GET /v1/challenge-links/:token` (optional auth). */
export interface ChallengeLinkPreview {
  token: string;
  challenger: {
    userId: string;
    displayName: string | null;
    /** Build the picture URL with `userAvatarImageUrl(userId, avatarVersion)`; null = no picture. */
    avatarVersion: string | null;
  };
  game: Game;
  /** The day the link was minted for (the challenger's local date). */
  periodKey: string;
  /**
   * Whether that day is still the day to play. With `?today=<YYYY-MM-DD>` (the
   * viewer's local date) it is `isChallengeDayCurrent(periodKey, today)`;
   * without it (the preview card, older clients) the server's UTC today ±1.
   * Once false the link still opens; it just shows the game on the viewer's
   * current day, with no score.
   */
  current: boolean;
  /** The challenger's readable score for that day, only while `current`. */
  score: ChallengeLinkScore | null;
  /** The challenger posted that game that day (a loss or unread text has no `score`). Only while `current`. */
  challengerPlayed: boolean;
  /**
   * Add would make the friendship at once right now: inside
   * `CHALLENGE_LINK_INSTANT_DAYS` of minting and fewer than
   * `CHALLENGE_LINK_INSTANT_USES` instant joins so far. Otherwise Add sends an
   * ordinary friend request.
   */
  instant: boolean;
  viewer?: ChallengeLinkViewer;
  /**
   * Changes whenever what the preview card draws changes (the day, whether it
   * is current, the score). The `/c` page puts it on `og:image` as `?v=` so a
   * cached card is never shown for a newer state. Optional: older servers omit it.
   */
  cardVersion?: string;
}

/**
 * The one rule for "is this challenge's day still the day to play" (pokes v2,
 * B3/C5): only when it is the viewer's own local date. A day behind is over; a
 * day ahead (the challenger is past midnight in an earlier-rising timezone) is
 * a different puzzle from the one the viewer can play. Used by the server when
 * the client sends `?today=`, by the landing, the game detail, inbox rows and
 * push taps.
 */
export function isChallengeDayCurrent(periodKey: string, viewerToday: string): boolean {
  return periodKey === viewerToday;
}

/** `POST /v1/challenge-links/:token/join` — the landing's Add button. */
export interface JoinChallengeLinkResponse {
  /** `accepted`: friends now (or already). `pending`: an ordinary friend request was sent. */
  status: "accepted" | "pending";
  /** The challenger, when `accepted`. */
  friend: FriendSummary | null;
  /** This tap made the friendship through the link (one of its instant uses). */
  instant: boolean;
}
