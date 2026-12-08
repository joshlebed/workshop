// Pokes v2 reads for the game detail (docs/highscore-pokes-v2.md): one game
// whether or not it is in My Games, and the challenge a `?challenge=` token
// names. Query keys sit under "games" so a broad `["games"]` invalidation
// refreshes them too.

import { apiRequest } from "@workshop/api-client/api";
import type {
  ChallengeLinkPreview,
  JoinChallengeLinkResponse,
} from "@workshop/shared/challengeLinks";
import type { GameDetailResponse } from "@workshop/shared/games";

export const gameDetailKeys = {
  detail: (gameId: string) => ["games", "detail", gameId] as const,
  challenge: (token: string) => ["games", "challenge-link", token] as const,
};

/** `GET /v1/games/:id` — any game, with `inLibrary` and the friends who have it. 404 = no such game. */
export function fetchGameDetail(gameId: string, token: string | null): Promise<GameDetailResponse> {
  return apiRequest<GameDetailResponse>({
    method: "GET",
    path: `/v1/games/${encodeURIComponent(gameId)}`,
    token,
  });
}

/** `GET /v1/challenge-links/:token` — the challenger, the game and (while current) the score. */
export function fetchChallengeLinkPreview(
  linkToken: string,
  token: string | null,
): Promise<ChallengeLinkPreview> {
  return apiRequest<ChallengeLinkPreview>({
    method: "GET",
    path: `/v1/challenge-links/${encodeURIComponent(linkToken)}`,
    token,
  });
}

/** `POST /v1/challenge-links/:token/join` — Add the challenger: friends now, or a request sent. */
export function joinChallengeLink(
  linkToken: string,
  token: string | null,
): Promise<JoinChallengeLinkResponse> {
  return apiRequest<JoinChallengeLinkResponse>({
    method: "POST",
    path: `/v1/challenge-links/${encodeURIComponent(linkToken)}/join`,
    token,
  });
}
