// The challenge-link landing's two calls (`/c/:token`): resolve the link and
// join it. Types: `@workshop/shared/challengeLinks`. The resolve steers
// navigation, so it is zod-validated (only the fields the landings read) and
// a malformed body is a clean error, never a crash.

import { apiRequest } from "@workshop/api-client/api";
import { z } from "zod";

const challengeLinkPreviewSchema = z.object({
  token: z.string(),
  challenger: z.object({
    userId: z.string(),
    displayName: z.string().nullable(),
    avatarVersion: z.string().nullable().optional(),
  }),
  game: z.object({ id: z.string(), title: z.string(), iconUrl: z.string().nullable() }),
  periodKey: z.string(),
  current: z.boolean(),
  score: z.object({ value: z.number(), display: z.string() }).nullable(),
  challengerPlayed: z.boolean().optional(),
  instant: z.boolean(),
  viewer: z
    .object({
      isSelf: z.boolean(),
      isFriend: z.boolean(),
      hasGame: z.boolean().optional(),
      requestPending: z.boolean(),
    })
    .optional(),
});

export type ChallengeLinkLanding = z.infer<typeof challengeLinkPreviewSchema>;

const joinResponseSchema = z.object({
  status: z.enum(["accepted", "pending"]),
  friend: z.object({ userId: z.string(), displayName: z.string().nullable() }).nullable(),
  instant: z.boolean(),
});

/** Query key: kept outside `["games"]` so a games invalidation never re-runs the landing's one-shot decision. */
export const challengeLinkQueryKey = (linkToken: string, signedIn: boolean) =>
  ["challengeLink", linkToken, signedIn ? "viewer" : "public"] as const;

/**
 * `GET /v1/challenge-links/:token?src=<src>` — optional auth. Signed out, only
 * the public part; signed in, `viewer` too. 404 for a dead token or a block
 * either way.
 */
export async function fetchChallengeLink(
  linkToken: string,
  token: string | null,
  src: "landing" | "sign-in",
): Promise<ChallengeLinkLanding> {
  const raw = await apiRequest<unknown>({
    method: "GET",
    // The server counts `landing` and calls anything else `other`.
    path: `/v1/challenge-links/${encodeURIComponent(linkToken)}?src=${src}`,
    token,
  });
  return challengeLinkPreviewSchema.parse(raw);
}

/**
 * `POST /v1/challenge-links/:token/join` — the landing's Add. `accepted` =
 * friends now; `pending` = an ordinary friend request was sent. Never adds the game.
 */
export async function joinChallengeLink(linkToken: string, token: string | null) {
  const raw = await apiRequest<unknown>({
    method: "POST",
    path: `/v1/challenge-links/${encodeURIComponent(linkToken)}/join`,
    token,
  });
  return joinResponseSchema.parse(raw);
}
