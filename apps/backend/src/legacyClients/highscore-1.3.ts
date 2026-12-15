// What HighScore 1.3.0 and 1.3.1 send and read, pinned for the contract test
// beside this file. Both binaries run the same OTA JS, built from git e9b0e2b
// (#727). Every schema here is copied from that commit, not imported from
// `@workshop/shared`, so changing a current type cannot also change what the
// test expects. The one older shape comes from 2e1fb9e^, the last JS before
// pokes v2 (#658). These clients stay installed, so these shapes must keep
// working. Add a new file for another release instead of editing this one.

import { z } from "zod";

/** Where each shape below was copied from. Paths are as of that commit. */
export const SOURCE = {
  ota: "e9b0e2b",
  preV2: "2e1fb9e^",
} as const;

/**
 * Headers from `apiRequest` (packages/api-client/src/api.ts@e9b0e2b) on iOS,
 * with `configureApiClient({ client: "highscore" })` from
 * apps/highscore/app/_layout.tsx@e9b0e2b. Native fetch sends no `Origin`.
 */
export function nativeHeaders(
  token: string | null,
  options: { appVersion?: "1.3.0" | "1.3.1"; sessionVersion?: "2" | null } = {},
): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Workshop-Platform": "ios",
    "X-Workshop-App-Version": options.appVersion ?? "1.3.0",
    "X-Workshop-Client": "highscore",
  };
  // Always "2" at e9b0e2b. Null replays an install from before managed sessions.
  if (options.sessionVersion !== null) headers["X-Workshop-Session-Version"] = "2";
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

// --- Requests ---------------------------------------------------------------

/** `requestManagedRefresh`, apps/highscore/src/hooks/useAuth.tsx@e9b0e2b. */
export const refreshBody = (refreshToken: string) => ({ refreshToken });

/**
 * `PUT /v1/games/:id/scores` from the paste sheet: GamesHome.tsx@e9b0e2b sends
 * `{ periodKey, scoreRaw, entrySource: "paste", ...extras.body, note? }`, and
 * `buildPostExtras` (games/lib/scorePicker.ts@e9b0e2b) always sets
 * `previewSeen`. No pick, no revision and no precondition fields.
 */
export const pasteScoreBody = (periodKey: string, scoreRaw: string) => ({
  periodKey,
  scoreRaw,
  entrySource: "paste",
  previewSeen: false,
});

/** The share-extension post, PickGame.tsx@e9b0e2b (`via=share-extension`). */
export const shareExtensionScoreBody = (periodKey: string, scoreRaw: string) => ({
  periodKey,
  scoreRaw,
  entrySource: "share_extension",
  previewSeen: true,
});

/** "Moved to <game>" in usePostedScoreNotice.ts@e9b0e2b: no `entrySource`. */
export const wrongGameMoveBody = (periodKey: string, scoreRaw: string, fromGameId: string) => ({
  periodKey,
  scoreRaw,
  previewSeen: true,
  wrongGame: { gameId: fromGameId, choice: "there" },
});

// --- Responses ----------------------------------------------------------------

/**
 * `apiRequest` only turns a failure into an `ApiError` when the body has a
 * string `error` and `code` (api.ts@e9b0e2b, `isApiError`). Otherwise the
 * player sees "http 409" and the server's message is lost.
 */
export const errorEnvelopeSchema = z.object({ error: z.string(), code: z.string() });

/** `User`, packages/shared/src/types.ts@e9b0e2b:78. */
const userSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  displayName: z.string().nullable(),
  isAdmin: z.boolean(),
  avatarUrl: z.string().nullable(),
  letterboxdUsername: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/**
 * `AuthResponse`, packages/shared/src/types.ts@e9b0e2b:173, for a managed
 * native session. `persistSessionCredentials`
 * (packages/api-client/src/sessionCredentials/impl.ts@e9b0e2b) throws "managed
 * native session missing refresh token" when there is no `refreshToken` and
 * none is stored, so a native response must carry one.
 */
export const managedAuthSchema = z.object({
  user: userSchema,
  token: z.string().min(1),
  refreshToken: z.string().min(1),
  sessionMode: z.literal("managed"),
  needsDisplayName: z.boolean(),
  impersonation: z.null(),
});

/** The same response for an install from before managed sessions (no refresh token kept). */
export const legacyAuthSchema = z.object({
  user: userSchema,
  token: z.string().min(1),
  sessionMode: z.literal("legacy").optional(),
  needsDisplayName: z.boolean(),
  impersonation: z.null(),
});

/** `GamesResponse.capabilities` (games.ts@e9b0e2b:249). The paste sheet previews only when `teach` is true. */
export const gamesResponseSchema = z.object({
  periodKey: z.string(),
  games: z.array(z.object({ game: z.object({ id: z.string() }) })),
  capabilities: z.object({ teach: z.boolean() }).partial().optional(),
});

/** `GameStandingsEntry`, packages/shared/src/games.ts@e9b0e2b:163. */
const standingsEntrySchema = z.object({
  userId: z.string(),
  displayName: z.string().nullable(),
  avatarVersion: z.string().nullable(),
  scoreRaw: z.string().nullable(),
  scoreValue: z.number().nullable(),
  rank: z.number().nullable(),
  updatedAt: z.string().nullable(),
  reactions: z.array(z.unknown()),
});

/**
 * `UpsertGameScoreResponse`, packages/shared/src/games.ts@e9b0e2b:502. The
 * cache writer puts `standings` straight into the games list.
 */
export const upsertScoreResponseSchema = z.object({
  score: z.object({
    gameId: z.string(),
    userId: z.string(),
    periodKey: z.string(),
    scoreValue: z.number().nullable(),
    scoreRaw: z.string(),
    note: z.string().nullable().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  }),
  teach: z
    .object({
      eligible: z.boolean(),
      needsDirection: z.boolean(),
      suggestedDirection: z.enum(["asc", "desc"]).nullable(),
    })
    .optional(),
  standings: z
    .object({
      periodKey: z.string(),
      entries: z.array(standingsEntrySchema),
      viewerHasPlayed: z.boolean(),
      viewerStreak: z.number(),
    })
    .optional(),
  check: z
    .object({
      wrongGame: z
        .object({ game: z.object({ id: z.string() }), inMyGames: z.boolean() })
        .nullable(),
      sameTextPeriodKey: z.string().nullable(),
    })
    .optional(),
});

/** `SendGameNudgeResponse` + `GameNudgeState`, packages/shared/src/games.ts@e9b0e2b:310-348. */
export const sendNudgeResponseSchema = z.object({
  nudges: z.object({
    limit: z.number().nullable(),
    remaining: z.number().nullable(),
    nudgedUserIds: z.array(z.string()),
    challengedUserIds: z.array(z.string()).optional(),
    reachableUserIds: z.array(z.string()),
    canSend: z.boolean(),
  }),
  kind: z.enum(["poke", "challenge"]).optional(),
});

// Copied as-is from packages/api-client/src/friends.ts@e9b0e2b, where the
// client parses these with zod and fails the screen on a mismatch.
const friendUserSchema = z.object({
  userId: z.string(),
  displayName: z.string().nullable(),
  avatarVersion: z.string().nullable().optional(),
});
const friendSummarySchema = friendUserSchema.extend({ friendsSince: z.string() });

export const friendInviteResponseSchema = z.object({ token: z.string(), url: z.string() });

export const friendRequestPreviewSchema = z.object({
  inviter: z.object({ userId: z.string(), displayName: z.string().nullable() }),
  status: z.enum(["pending", "accepted", "declined"]),
  viewerIsFriend: z.boolean().default(false),
  instant: z.boolean().optional(),
});

export const acceptFriendRequestResponseSchema = z.object({
  friend: friendSummarySchema,
  status: z.enum(["accepted", "pending"]).optional(),
});

/** Pre-v2 JS: no `?pending=1`, and only `friend` is read (friends.ts@2e1fb9e^:53). */
export const preV2AcceptFriendRequestResponseSchema = z.object({ friend: friendSummarySchema });

export const sendFriendRequestResponseSchema = z.object({
  status: z.enum(["pending", "accepted"]),
  friend: friendSummarySchema.nullable(),
});

/** `fetchFriendProfile`, friends.ts@e9b0e2b. `games` is checked by length only. */
export const friendProfileResponseSchema = z.object({
  user: friendUserSchema,
  relationship: z.enum(["self", "friends", "outbound", "inbound", "none"]),
  friendsSince: z.string().nullable(),
  mutualFriends: z.array(friendUserSchema),
  friends: z
    .array(friendUserSchema.extend({ avatarVersion: z.string().nullable() }))
    .nullable()
    .optional(),
  periodKey: z.string(),
  games: z.array(z.unknown()).nullable(),
});

// Copied as-is from apps/highscore/src/games/api/games.ts@e9b0e2b (`/g/:token`).
export const gameShareLinkResponseSchema = z.object({ token: z.string(), url: z.string() });
export const gameShareLinkPreviewSchema = z.object({
  user: z.object({ userId: z.string(), displayName: z.string().nullable() }),
  viewer: z.object({ isSelf: z.boolean(), isFriend: z.boolean() }).optional(),
});
