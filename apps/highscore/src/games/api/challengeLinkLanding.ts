// The challenge-link landing's resolve (`/c/:token`); its join is the shared
// `challengeLinkJoin.ts`. Types: `@workshop/shared/challengeLinks`. The resolve steers
// navigation, so a malformed body is a clean error, never a crash.

import { apiRequestParsed } from "@workshop/api-client/api";
import {
  type ChallengeLinkPreview,
  challengeLinkPreviewSchema,
} from "@workshop/shared/challengeLinks";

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
export function fetchChallengeLink(
  linkToken: string,
  token: string | null,
  src: "landing" | "sign-in",
  today: string,
): Promise<ChallengeLinkPreview> {
  // The server counts `landing` and calls anything else `other`.
  const params = new URLSearchParams({ src, today });
  return apiRequestParsed({
    method: "GET",
    path: `/v1/challenge-links/${encodeURIComponent(linkToken)}?${params.toString()}`,
    errorPath: "/v1/challenge-links/:token",
    token,
    schema: challengeLinkPreviewSchema,
  });
}
