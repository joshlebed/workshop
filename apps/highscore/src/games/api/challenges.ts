// Pokes v2: the challenge menu's friends and the challenge link
// (docs/highscore-pokes-v2.md). Both routes answer a v2 viewer only.

import { apiRequest } from "@workshop/api-client/api";
import type { ChallengeLinkResponse } from "@workshop/shared/challengeLinks";
import type { ChallengeCandidatesResponse } from "@workshop/shared/games";

/** Cache key for the challenge menu of one game and day. */
export function challengeCandidatesKey(gameId: string, periodKey: string) {
  return ["games", "challenge-candidates", gameId, periodKey] as const;
}

/** `GET /v1/games/:id/challenge-candidates` — friends who have not posted it that day. */
export function fetchChallengeCandidates(
  gameId: string,
  periodKey: string,
  token: string | null,
): Promise<ChallengeCandidatesResponse> {
  return apiRequest<ChallengeCandidatesResponse>({
    method: "GET",
    path: `/v1/games/${gameId}/challenge-candidates?periodKey=${encodeURIComponent(periodKey)}`,
    token,
  });
}

/** `POST /v1/games/:id/challenge-link` — mint or reuse my link for (game, day). No score needed. */
export function createChallengeLink(
  gameId: string,
  periodKey: string,
  token: string | null,
): Promise<ChallengeLinkResponse> {
  return apiRequest<ChallengeLinkResponse>({
    method: "POST",
    path: `/v1/games/${gameId}/challenge-link`,
    body: { periodKey },
    token,
  });
}
