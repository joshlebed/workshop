// Games-surface API (spec §3.7, G1a/G2a) — the new flag-gated `/v1/games`
// routes. Entirely separate from the Lists leaderboard wrappers in
// `scores.ts`; nothing here touches `/v1/items` or `/v1/lists`.

import { apiRequest } from "@workshop/api-client/api";
import type {
  AcceptGameChallengeResponse,
  AddGameResponse,
  GameCatalogResponse,
  GameChallengePreview,
  GameChallengeResponse,
  GameDiscoveryResponse,
  GameLeaderboardResponse,
  GameScoreDirection,
  GameScorePreview,
  GameShareLinkPreview,
  GameShareLinkResponse,
  GamesResponse,
  SendGameNudgeResponse,
  SetGameScoreSpecResponse,
  SetScoreNoteResponse,
  UpsertGameScoreRequest,
  UpsertGameScoreResponse,
} from "@workshop/shared/games";
import type { ScoreSpec } from "@workshop/shared/scoreParsing";
import type { SummarySpec } from "@workshop/shared/summarySpec";
import { z } from "zod";

const gameShareLinkResponseSchema = z.object({ token: z.string(), url: z.string() });

const gameShareLinkPreviewSchema = z.object({
  user: z.object({ userId: z.string(), displayName: z.string().nullable() }),
  viewer: z.object({ isSelf: z.boolean(), isFriend: z.boolean() }).optional(),
});

/**
 * `POST /v1/game-share` — mint/reuse my per-day "play with me" link (`/g/:token`),
 * the call-to-action appended to the Games-tab copy-scores recap. Idempotent
 * per day on the server, so re-copying returns the same link.
 */
export async function createGameShareLink(token: string | null): Promise<GameShareLinkResponse> {
  const raw = await apiRequest<unknown>({ method: "POST", path: "/v1/game-share", token });
  return gameShareLinkResponseSchema.parse(raw);
}

/**
 * `GET /v1/game-share/:token` — resolve a play link to its sharer + (for a
 * signed-in request) the viewer's relationship, which drives the `/g/:token`
 * landing's routing. Zod-validated: the response steers navigation, so a
 * malformed body should surface as a clean error, not a crash.
 */
export async function fetchGameShareLink(
  linkToken: string,
  token: string | null,
): Promise<GameShareLinkPreview> {
  const raw = await apiRequest<unknown>({
    method: "GET",
    path: `/v1/game-share/${encodeURIComponent(linkToken)}`,
    token,
  });
  return gameShareLinkPreviewSchema.parse(raw);
}

const challengeScoreSchema = z.object({
  value: z.number().nullable(),
  summary: z.string().nullable(),
  display: z.string(),
});

const challengeGameSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  iconUrl: z.string().nullable(),
  scoreDirection: z.enum(["asc", "desc"]),
  scoreUnit: z.enum(["seconds"]).nullable(),
});

const gameChallengeResponseSchema = z.object({
  token: z.string(),
  url: z.string(),
  gameTitle: z.string(),
  periodKey: z.string(),
  expiresAt: z.string(),
  score: challengeScoreSchema,
});

const gameChallengePreviewSchema = z.object({
  token: z.string(),
  challenger: z.object({ userId: z.string(), displayName: z.string().nullable() }),
  game: challengeGameSchema,
  periodKey: z.string(),
  score: challengeScoreSchema,
  expiresAt: z.string(),
  expired: z.boolean(),
  viewer: z
    .object({
      isSelf: z.boolean(),
      isFriend: z.boolean(),
      hasGame: z.boolean(),
      accepted: z.boolean(),
      score: challengeScoreSchema.nullable(),
    })
    .optional(),
});

/**
 * `POST /v1/games/:id/challenges` — mint/reuse my challenge link (`/c/:token`)
 * for this game and day. 409 until I've posted that day.
 */
export async function createGameChallenge(
  gameId: string,
  periodKey: string,
  token: string | null,
): Promise<GameChallengeResponse> {
  const raw = await apiRequest<unknown>({
    method: "POST",
    path: `/v1/games/${encodeURIComponent(gameId)}/challenges`,
    body: { periodKey },
    token,
  });
  return gameChallengeResponseSchema.parse(raw);
}

/**
 * `GET /v1/challenges/:token` — public for anyone (the signed-out landing),
 * plus `viewer` when signed in. `src=landing` tags the funnel log line.
 */
export async function fetchGameChallenge(
  challengeToken: string,
  token: string | null,
): Promise<GameChallengePreview> {
  const raw = await apiRequest<unknown>({
    method: "GET",
    path: `/v1/challenges/${encodeURIComponent(challengeToken)}?src=landing`,
    token,
  });
  return gameChallengePreviewSchema.parse(raw);
}

/** `POST /v1/challenges/:token/accept` — friendship + game; 410 once expired. */
export function acceptGameChallenge(
  challengeToken: string,
  token: string | null,
): Promise<AcceptGameChallengeResponse> {
  return apiRequest<AcceptGameChallengeResponse>({
    method: "POST",
    path: `/v1/challenges/${encodeURIComponent(challengeToken)}/accept`,
    token,
  });
}

export function fetchMyGames(periodKey: string, token: string | null): Promise<GamesResponse> {
  const params = new URLSearchParams({ period: periodKey });
  return apiRequest<GamesResponse>({
    method: "GET",
    path: `/v1/games?${params.toString()}`,
    token,
  });
}

export function addGame(url: string, token: string | null): Promise<AddGameResponse> {
  return apiRequest<AddGameResponse>({
    method: "POST",
    path: "/v1/games",
    body: { url },
    token,
  });
}

export function removeGame(gameId: string, token: string | null): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>({
    method: "DELETE",
    path: `/v1/games/${gameId}`,
    token,
  });
}

export function moveGame(
  gameId: string,
  body: { beforeGameId: string | null; afterGameId: string | null },
  token: string | null,
): Promise<{ position: number | null; rebalanced: boolean }> {
  return apiRequest<{ position: number | null; rebalanced: boolean }>({
    method: "POST",
    path: `/v1/games/${gameId}/move`,
    body,
    token,
  });
}

/** `POST /v1/games/:id/nudges` — nudge a friend who also played that day. */
export function sendGameNudge(
  gameId: string,
  body: { userId: string; periodKey: string },
  token: string | null,
): Promise<SendGameNudgeResponse> {
  return apiRequest<SendGameNudgeResponse>({
    method: "POST",
    path: `/v1/games/${gameId}/nudges`,
    body,
    token,
  });
}

export function upsertGameScore(
  gameId: string,
  // `pick` and the rest are teach v2 only; a server without it ignores them.
  body: { periodKey: string; scoreRaw: string } & Partial<
    Omit<UpsertGameScoreRequest, "periodKey" | "scoreRaw">
  >,
  token: string | null,
): Promise<UpsertGameScoreResponse> {
  return apiRequest<UpsertGameScoreResponse>({
    method: "PUT",
    path: `/v1/games/${gameId}/scores`,
    body,
    token,
  });
}

const gameScorePreviewResponseSchema = z.object({
  preview: z.object({
    parseStatus: z.enum(["score", "no_result", "failed"]),
    scoreValue: z.number().nullable(),
    scoreSummary: z.string().nullable(),
  }),
});

/**
 * `POST /v1/games/:id/scores/preview` — what posting this text would store,
 * without storing it. Only callable when the server says so
 * (`capabilities.codeParsing` on `GET /v1/games`); it 404s otherwise. Null
 * when the response isn't the shape we expect: a preview must never be the
 * thing that breaks posting.
 */
export async function previewGameScore(
  gameId: string,
  scoreRaw: string,
  token: string | null,
  signal?: AbortSignal,
): Promise<GameScorePreview | null> {
  const raw = await apiRequest<unknown>({
    method: "POST",
    path: `/v1/games/${gameId}/scores/preview`,
    body: { scoreRaw },
    token,
    ...(signal ? { signal } : {}),
  });
  const parsed = gameScorePreviewResponseSchema.safeParse(raw);
  return parsed.success ? parsed.data.preview : null;
}

/** `DELETE /v1/games/:id/scores/:periodKey` — clear your score for that day. */
export function clearGameScore(
  gameId: string,
  periodKey: string,
  token: string | null,
): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>({
    method: "DELETE",
    path: `/v1/games/${gameId}/scores/${periodKey}`,
    token,
  });
}

/**
 * `PUT /v1/games/:id/scores/:periodKey/note` — set (or, with null / blank,
 * clear) the caller's note on their own score for that day. Never changes the
 * score or its rank; a later re-post keeps it.
 */
export function setScoreNote(
  gameId: string,
  periodKey: string,
  note: string | null,
  token: string | null,
): Promise<SetScoreNoteResponse> {
  return apiRequest<SetScoreNoteResponse>({
    method: "PUT",
    path: `/v1/games/${gameId}/scores/${periodKey}/note`,
    body: { note },
    token,
  });
}

/**
 * `PUT /v1/games/:id/score-spec` — teach a non-registry game its parser (the
 * tap-the-score flow) and, optionally, its recap formatter (`summarySpec`,
 * built from the lines kept in the recap preview). The server re-runs `spec`
 * against `exampleRaw` and rejects the write unless it reproduces
 * `expectedValue`; a `summarySpec` must render the example to something.
 */
export function setGameScoreSpec(
  gameId: string,
  body: {
    spec: ScoreSpec;
    exampleRaw: string;
    expectedValue: number;
    scoreDirection: GameScoreDirection;
    summarySpec: SummarySpec | null;
  },
  token: string | null,
): Promise<SetGameScoreSpecResponse> {
  return apiRequest<SetGameScoreSpecResponse>({
    method: "PUT",
    path: `/v1/games/${gameId}/score-spec`,
    body,
    token,
  });
}

/**
 * `GET /v1/games/discovery` (G2a) — friends' games, each tagged with which
 * friends play it, ranked by friend count. `friendUserId` narrows to one friend
 * (the post-accept picker). `includeOwned` keeps games I already added in the
 * feed (tagged `inMyGames`) so the + sheet can show the full "what my friends
 * play" list; omit it for the addable-only feeds (post-accept picker,
 * friends-but-no-games empty state).
 */
export function fetchGameDiscovery(
  token: string | null,
  options: {
    friendUserId?: string;
    includeOwned?: boolean;
    /**
     * Rank across these people instead of all friends — friends and
     * friends-of-friends only (the post-accept picker: new friend + the
     * mutuals just requested). Takes precedence over `friendUserId`.
     */
    userIds?: readonly string[];
  } = {},
): Promise<GameDiscoveryResponse> {
  const params = new URLSearchParams();
  if (options.friendUserId) params.set("friend", options.friendUserId);
  if (options.userIds && options.userIds.length > 0) params.set("users", options.userIds.join(","));
  if (options.includeOwned) params.set("includeOwned", "1");
  const qs = params.toString();
  return apiRequest<GameDiscoveryResponse>({
    method: "GET",
    path: `/v1/games/discovery${qs ? `?${qs}` : ""}`,
    token,
  });
}

/**
 * `GET /v1/games/catalog` — the "All games" view: registry games plus any
 * user-added game two or more people play, each with its platform-wide
 * player count, which of my friends play it, and whether it's in My Games.
 */
export function fetchGameCatalog(token: string | null): Promise<GameCatalogResponse> {
  return apiRequest<GameCatalogResponse>({ method: "GET", path: "/v1/games/catalog", token });
}

export function fetchGameLeaderboard(
  gameId: string,
  periodKey: string,
  token: string | null,
): Promise<GameLeaderboardResponse> {
  const params = new URLSearchParams({ period: periodKey });
  return apiRequest<GameLeaderboardResponse>({
    method: "GET",
    path: `/v1/games/${gameId}/leaderboard?${params.toString()}`,
    token,
  });
}
