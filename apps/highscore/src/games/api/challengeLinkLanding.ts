// The challenge-link landing's resolve (`/c/:token`); its join is the shared
// `challengeLinkJoin.ts`. Types: `@workshop/shared/challengeLinks`. The resolve steers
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

/** Query key: kept outside `["games"]` so a games invalidation never re-runs the landing's one-shot decision. */
export const challengeLinkQueryKey = (linkToken: string, signedIn: boolean, today: string) =>
  ["challengeLink", linkToken, signedIn ? "viewer" : "public", today] as const;

/**
 * `GET /v1/challenge-links/:token?src=<src>&today=<YYYY-MM-DD>` — optional
 * auth. Signed out, only the public part; signed in, `viewer` too (an expired
 * session is a 401, which `apiRequest` refreshes and retries). `today` is the
 * viewer's local date, so `current` follows `isChallengeDayCurrent`. 404 for a
 * dead token or a block either way.
 */
export async function fetchChallengeLink(
  linkToken: string,
  token: string | null,
  src: "landing" | "sign-in",
  today: string,
): Promise<ChallengeLinkLanding> {
  // The server counts `landing` and calls anything else `other`.
  const params = new URLSearchParams({ src, today });
  const raw = await apiRequest<unknown>({
    method: "GET",
    path: `/v1/challenge-links/${encodeURIComponent(linkToken)}?${params.toString()}`,
    token,
  });
  return challengeLinkPreviewSchema.parse(raw);
}
