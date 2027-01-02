// Challenge links (`/c/:token`, pokes v2) and friend-request news: shared
// types for `POST /v1/games/:id/challenge-link`, `GET /v1/challenge-links/:token`
// and `POST /v1/challenge-links/:token/join`. Imported by Metro: keep runtime
// dependencies limited to Zod and import siblings by package subpath.
// Product rules: root CLAUDE.md → "Challenge links".

import { gameSchema } from "@workshop/shared/games";
import { optional, orElse } from "@workshop/shared/lenient";
import { z } from "zod";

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
  /** `https://highscore.live/c/<token>` (`http://localhost:8082/c/<token>` locally). */
  url: string;
  /**
   * The link's preview image as the link's page names it right now
   * (`/og/c/<token>.png?v=<cardVersion>`), so the app pre-warms the URL a
   * crawler will fetch. Optional: older servers omit it.
   */
  cardImageUrl?: string;
}

/** The challenger's score for the link's day, read live, while that day is current. */
const challengeLinkScoreSchema = z.object({
  /** Raw numeric value (seconds for a time game). */
  value: z.number(),
  /** Server-formatted for display (`formatScoreValue`): `937`, `0:42`, `23h 00m`. */
  display: z.string(),
});
export type ChallengeLinkScore = z.infer<typeof challengeLinkScoreSchema>;

/** Viewer-relative part of a resolve, present only for a signed-in viewer. */
const challengeLinkViewerSchema = z.object({
  isSelf: z.boolean(),
  isFriend: z.boolean(),
  /** The game is in the viewer's My Games. */
  hasGame: orElse(z.boolean().default(false), false),
  /** The viewer has a pending friend request out to the challenger ("Requested"). */
  requestPending: z.boolean(),
});
export type ChallengeLinkViewer = z.infer<typeof challengeLinkViewerSchema>;

/** `GET /v1/challenge-links/:token` (optional auth). */
export const challengeLinkPreviewSchema = z.object({
  token: z.string(),
  challenger: z.object({
    userId: z.string(),
    displayName: z.string().nullable(),
    /** Build the picture URL with `userAvatarImageUrl(userId, avatarVersion)`; null = no picture. */
    avatarVersion: orElse(z.string().nullable().default(null), null),
  }),
  game: gameSchema,
  /** The day the link was minted for (the challenger's local date). */
  periodKey: z.string(),
  /**
   * Whether that day is still the day to play. With `?today=<YYYY-MM-DD>` (the
   * viewer's local date) it is `isChallengeDayCurrent(periodKey, today)`;
   * without it (the preview card, older clients) the server's UTC today ±1.
   * Once false the link still opens; it just shows the game on the viewer's
   * current day, with no score.
   */
  current: z.boolean(),
  /** The challenger's readable score for that day, only while `current`. */
  score: orElse(challengeLinkScoreSchema.nullable(), null),
  /** The challenger posted that game that day (a loss or unread text has no `score`). Only while `current`. */
  challengerPlayed: orElse(z.boolean().default(false), false),
  /**
   * Add would make the friendship at once right now: inside
   * `CHALLENGE_LINK_INSTANT_DAYS` of minting and fewer than
   * `CHALLENGE_LINK_INSTANT_USES` instant joins so far. Otherwise Add sends an
   * ordinary friend request.
   */
  instant: z.boolean(),
  viewer: challengeLinkViewerSchema.optional(),
  /**
   * Changes whenever what the preview card draws changes (the day, whether it
   * is current, the score). The `/c` page puts it on `og:image` as `?v=` so a
   * cached card is never shown for a newer state. Optional: older servers omit it.
   */
  cardVersion: optional(z.string()),
});
export type ChallengeLinkPreview = z.infer<typeof challengeLinkPreviewSchema>;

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

/** The challenger in an `accepted` join reply: a `FriendSummary`. */
const joinedFriendSchema = z.object({
  userId: z.string().min(1),
  displayName: z.string().nullable(),
  /** Optional: the join reply has never sent it; other friend shapes do. */
  avatarVersion: z.string().nullable().optional(),
  friendsSince: z.string(),
});

/**
 * `POST /v1/challenge-links/:token/join` — the Add on the landing and on the
 * game detail's pinned score. `accepted`: friends now (or already: a replay is
 * `accepted` with `instant: false`). `pending`: an ordinary friend request was
 * sent, with `friend: null`. `instant`: this tap made the friendship through
 * one of the link's instant uses. Clients call it through `apiRequestParsed`.
 */
export const joinChallengeLinkResponseSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("accepted"), friend: joinedFriendSchema, instant: z.boolean() }),
  z.object({ status: z.literal("pending"), friend: z.null(), instant: z.boolean() }),
]);
export type JoinChallengeLinkResponse = z.infer<typeof joinChallengeLinkResponseSchema>;
