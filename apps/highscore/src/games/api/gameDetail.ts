// Reads for the game detail (apps/highscore/CLAUDE.md → "Game detail for any
// game"): one game
// whether or not it is in My Games, and the challenge a `?challenge=` token
// names. Query keys sit under "games" so a broad `["games"]` invalidation
// refreshes them too.

import { apiRequest } from "@workshop/api-client/api";
import type {
  ChallengeLinkPreview,
  JoinChallengeLinkResponse,
} from "@workshop/shared/challengeLinks";
import type { GameDetailResponse } from "@workshop/shared/games";

/**
 * What a list row already knows about a game (inbox, profile rows): enough for
 * the game detail to draw its header at once while the rest loads.
 */
export interface GamePreview {
  title: string;
  iconUrl: string | null;
}

/** Outside "games" on purpose: a broad invalidation must not drop it, and it has no fetch. */
export const gamePreviewKey = (gameId: string) => ["game-preview", gameId] as const;

export const gameDetailKeys = {
  detail: (gameId: string) => ["games", "detail", gameId] as const,
  /** Without `today`: the prefix of every day's read of that link (for invalidation). */
  challenge: (token: string, today?: string) =>
    today
      ? (["games", "challenge-link", token, today] as const)
      : (["games", "challenge-link", token] as const),
};

/** `GET /v1/games/:id` — any game, with `inLibrary` and the friends who have it. 404 = no such game. */
export function fetchGameDetail(gameId: string, token: string | null): Promise<GameDetailResponse> {
  return apiRequest<GameDetailResponse>({
    method: "GET",
    path: `/v1/games/${encodeURIComponent(gameId)}`,
    token,
  });
}

/**
 * `GET /v1/challenge-links/:token?today=<YYYY-MM-DD>` — the challenger, the
 * game and (while the link's day is the viewer's `today`) the score.
 */
export function fetchChallengeLinkPreview(
  linkToken: string,
  token: string | null,
  today: string,
): Promise<ChallengeLinkPreview> {
  const params = new URLSearchParams({ today });
  return apiRequest<ChallengeLinkPreview>({
    method: "GET",
    path: `/v1/challenge-links/${encodeURIComponent(linkToken)}?${params.toString()}`,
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
