// Friends surface (spec §3.4, G2a) — shared types for the symmetric friend
// graph + share-link invites. Type-only module exported via the `./friends`
// subpath (like `./games`): the barrel's `.js` re-exports don't resolve under
// Metro, so the client imports this file directly.

import type { Game, ScoreCodeFields } from "./games.js";

/** One friend edge as seen from the viewer's side. */
export interface FriendSummary extends FriendUser {
  /** When the friendship edge was created (ISO). */
  friendsSince: string;
}

/** `GET /v1/friends` */
export interface FriendsResponse {
  friends: FriendSummary[];
}

/** `POST /v1/friends/invite` — a personal share-link invite. */
export interface FriendInviteResponse {
  token: string;
  url: string;
}

export type FriendRequestStatus = "pending" | "accepted" | "declined";

/** `GET /v1/friends/requests/:token` — preview the inviter before accepting. */
export interface FriendRequestPreview {
  inviter: {
    userId: string;
    displayName: string | null;
  };
  status: FriendRequestStatus;
  /**
   * True when the (optionally authenticated) viewer is already friends with
   * the inviter — the client skips the accept card and opens their profile.
   * Always false for anonymous requests and for the inviter's own link.
   */
  viewerIsFriend: boolean;
  /** Whether Add forms a friendship immediately. Optional for older servers. */
  instant?: boolean;
}

/** `POST /v1/friends/requests/:token/accept` */
export interface AcceptFriendRequestResponse {
  friend: FriendSummary;
  /**
   * Optional (absent from older servers = `accepted`). Accepting a directed
   * request is always `accepted`. An invite outside its instant-add limits
   * returns `pending`, and `friend.friendsSince` is then the request's time.
   */
  status?: "accepted" | "pending";
}

/** A user reference on the friends surface (requests, mutuals, profile). */
export interface FriendUser {
  userId: string;
  displayName: string | null;
  /** Picture hash for avatar URLs. Null skips the fetch. Older responses and name-only references omit it. */
  avatarVersion?: string | null;
}

/** One directed pending friend request, as seen from either side. */
export interface FriendRequestSummary extends FriendUser {
  /** When the request was sent (ISO). */
  requestedAt: string;
}

/** `GET /v1/friends/requests` — my pending directed requests. */
export interface FriendRequestsResponse {
  /** Requests other users sent me (accept/deny). */
  inbound: FriendRequestSummary[];
  /** Requests I sent that are still pending (cancel). */
  outbound: FriendRequestSummary[];
}

/**
 * `POST /v1/friends/requests` — send a directed request. `accepted` when the
 * target had already requested me (cross-requests auto-accept) or we were
 * already friends; `friend` is set iff `status === "accepted"`.
 */
export interface SendFriendRequestResponse {
  status: "pending" | "accepted";
  friend: FriendSummary | null;
}

/** One friend-of-friend suggestion. */
export interface MutualSummary extends FriendUser {
  /** Number of my friends who are friends with this person. */
  mutualCount: number;
  /** Which of my friends know them (social proof — all already my friends). */
  mutualFriends: FriendUser[];
}

/** `GET /v1/friends/mutuals` — friends of friends, most-connected first. */
export interface MutualsResponse {
  mutuals: MutualSummary[];
}

/** Viewer ↔ profile-subject relationship state. */
export type FriendshipState = "self" | "friends" | "outbound" | "inbound" | "none";

/** One game on a friend's profile, with their score for the viewed period. */
export interface FriendProfileGame {
  game: Game;
  /** Whether the viewer already has this game in My Games (gates quick-add). */
  viewerHasGame: boolean;
  /**
   * The profile subject's score for `periodKey`; null when unplayed. Only
   * populated when `relationship` is `friends` or `self` — non-friends see
   * the game list but never scores.
   */
  score: ({ scoreRaw: string; scoreValue: number | null } & ScoreCodeFields) | null;
}

/** `GET /v1/friends/users/:userId` */
export interface FriendProfileResponse {
  user: FriendUser;
  relationship: FriendshipState;
  /** Set iff `relationship === "friends"`. */
  friendsSince: string | null;
  /** My friends who are also their friends. */
  mutualFriends: FriendUser[];
  /**
   * Accepted friends, alphabetically, including the viewer if connected.
   * Blocks in either direction with the viewer are excluded. Null unless
   * the viewer is friends/self; absent on older servers.
   */
  friends?: (FriendUser & { avatarVersion: string | null })[] | null;
  periodKey: string;
  /**
   * Their games, visible to every viewer who can see the profile. Always an
   * array from current backends; `null` only in responses cached by clients
   * from before games went public.
   */
  games: FriendProfileGame[] | null;
}

/** Ranges the head-to-head screen offers. `all` = every day on record. */
export const HEAD_TO_HEAD_RANGES = ["7", "30", "all"] as const;
export type HeadToHeadRange = (typeof HEAD_TO_HEAD_RANGES)[number];

/** Who took a day both players posted. `none` = neither result could be compared. */
export type HeadToHeadOutcome = "win" | "loss" | "tie" | "none";

/** One day both players posted a score for the game, from the viewer's side. */
export interface HeadToHeadDay {
  periodKey: string;
  outcome: HeadToHeadOutcome;
  /** Parsed scores; null for a loss with no score or an unread share. */
  viewerScore: number | null;
  friendScore: number | null;
}

/** Totals for one side of a game in the range. */
export interface HeadToHeadSide {
  /** Days this player posted, whether or not the other did. */
  plays: number;
  /** Mean of their numeric scores in the range; null with none. */
  averageScore: number | null;
}

export interface HeadToHeadGame {
  game: Game;
  viewer: HeadToHeadSide;
  friend: HeadToHeadSide;
  /** Days both posted. `wins + losses + ties` can be lower (see `HeadToHeadOutcome`). */
  sharedDays: number;
  wins: number;
  losses: number;
  ties: number;
  /** The shared days, oldest first. */
  days: HeadToHeadDay[];
}

/** `GET /v1/friends/users/:userId/head-to-head?range=&today=` — friends only. */
export interface HeadToHeadResponse {
  friend: FriendUser;
  range: HeadToHeadRange;
  /** Inclusive first day of the range; null for `all`. */
  from: string | null;
  /** The viewer's "today" the range ends on. */
  to: string;
  /**
   * Every game both players posted to in the range, most shared days first.
   * A game only one of them played is not a head-to-head and is left out.
   */
  games: HeadToHeadGame[];
  /**
   * Whether the two have any game both posted to, in any range (all time up
   * to `to`): the profile hides its head-to-head panel when false. True
   * whenever `games` is non-empty. Absent on older servers.
   */
  anyShared?: boolean;
}
