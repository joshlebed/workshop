// The one `POST /v1/challenge-links/:token/join`, shared by the `/c/:token`
// landing and the game detail's pinned score. Each screen keeps its own resolve
// (`challengeLinkLanding.ts` sends `src=landing`, `gameDetail.ts` does not), its
// own cache key and its own navigation and refresh after a join.

import { apiRequestParsed } from "@workshop/api-client/api";
import {
  type JoinChallengeLinkResponse,
  joinChallengeLinkResponseSchema,
} from "@workshop/shared/challengeLinks";

/**
 * Add the challenger: `accepted` = friends now (or already), `pending` = an
 * ordinary friend request was sent. Never adds the game. A malformed 2xx
 * throws `ApiResponseShapeError` naming the route pattern, never the link
 * token. One send: a mutation does not retry it.
 */
export function joinChallengeLink(
  linkToken: string,
  token: string | null,
): Promise<JoinChallengeLinkResponse> {
  return apiRequestParsed({
    method: "POST",
    path: `/v1/challenge-links/${encodeURIComponent(linkToken)}/join`,
    errorPath: "/v1/challenge-links/:token/join",
    token,
    schema: joinChallengeLinkResponseSchema,
  });
}
