// Games-surface API (spec §3.7, G1a/G2a) — the new flag-gated `/v1/games`
// routes. Entirely separate from the Lists leaderboard wrappers in
// `scores.ts`; nothing here touches `/v1/items` or `/v1/lists`.

import { apiRequest, apiRequestParsed } from "@workshop/api-client/api";
import type {
  AddGameResponse,
  ClearGameScoreResponse,
  GameCatalogResponse,
  GameDiscoveryResponse,
  GameLeaderboardResponse,
  GameScoreDirection,
  GameScorePreview,
  GameShareLinkPreview,
  GameStandingsEntry,
  GamesResponse,
  PokesPerson,
  SendGameNudgeResponse,
  SetGameOrderRequest,
  SetGameOrderResponse,
  SetGameScoreSpecResponse,
  SetScoreNoteResponse,
  UpsertGameScoreRequest,
  UpsertGameScoreResponse,
} from "@workshop/shared/games";
import type { ScoreSpec } from "@workshop/shared/scoreParsing";
import type { SummarySpec } from "@workshop/shared/summarySpec";
import { z } from "zod";
import { parsePlayedBefore } from "../lib/playedBefore";

const gameShareLinkPreviewSchema = z.object({
  user: z.object({ userId: z.string(), displayName: z.string().nullable() }),
  viewer: z.object({ isSelf: z.boolean(), isFriend: z.boolean() }).optional(),
});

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

// Absent on older servers. A value of the wrong shape is read as absent too: a
// bad count must not cost the player their list.
const gameActivitySchema = z
  .object({
    recentScoreCount: z.number().int().nonnegative(),
    lastPlayedOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
  })
  .or(z.unknown().transform(() => ({})));

const invitedGameSchema = z.object({
  gameId: z.string().uuid(),
  game: z.object({ id: z.string().uuid(), title: z.string(), url: z.string() }),
  standings: z.object({
    periodKey: z.string(),
    viewerHasPlayed: z.literal(false),
    entries: z.array(
      z.object({
        userId: z.string().uuid(),
        displayName: z.string().nullable(),
        scoreValue: z.number().nullable(),
        scoreRaw: z.string().nullable(),
        inviteId: z.string().uuid().optional(),
      }),
    ),
  }),
});

// Only a validated ID on the row being shown can become an answer URL.
const inviteId = z.string().uuid();
function parseInvitation(entry: GameStandingsEntry) {
  if (entry.inviteId === undefined || inviteId.safeParse(entry.inviteId).success) return entry;
  return { ...entry, inviteId: undefined };
}

export async function fetchMyGames(
  periodKey: string,
  token: string | null,
): Promise<GamesResponse> {
  const params = new URLSearchParams({ period: periodKey });
  const response = await apiRequest<GamesResponse>({
    method: "GET",
    path: `/v1/games?${params.toString()}`,
    token,
  });
  return {
    ...response,
    invitedGames: Array.isArray(response.invitedGames)
      ? response.invitedGames.filter(
          (g) =>
            invitedGameSchema.safeParse(g).success &&
            g.gameId === g.game.id &&
            g.standings.periodKey === periodKey &&
            g.standings.entries.some((e) => e.inviteId),
        )
      : undefined,
    games: response.games.map(({ recentScoreCount, lastPlayedOn, ...game }) => ({
      ...game,
      standings: { ...game.standings, entries: game.standings.entries.map(parseInvitation) },
      ...gameActivitySchema.parse({ recentScoreCount, lastPlayedOn }),
    })),
  };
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

/**
 * `POST /v1/games/:id/restore` — undo a removal: the game returns to My Games
 * at the position and with the date added its removed row had.
 */
export function restoreGame(
  gameId: string,
  body: { position: number | null; addedAt: string },
  token: string | null,
): Promise<AddGameResponse> {
  return apiRequest<AddGameResponse>({
    method: "POST",
    path: `/v1/games/${gameId}/restore`,
    body,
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

/**
 * `PUT /v1/games/order` — save the whole order of My Games. A server from
 * before this call answers 404.
 */
export function setGameOrder(
  gameIds: string[],
  token: string | null,
): Promise<SetGameOrderResponse> {
  return apiRequest<SetGameOrderResponse>({
    method: "PUT",
    path: "/v1/games/order",
    body: { gameIds } satisfies SetGameOrderRequest,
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
): Promise<ClearGameScoreResponse> {
  return apiRequest<ClearGameScoreResponse>({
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
  noteSpoiler?: boolean,
): Promise<SetScoreNoteResponse> {
  return apiRequest<SetScoreNoteResponse>({
    method: "PUT",
    path: `/v1/games/${gameId}/scores/${periodKey}/note`,
    body: { note, noteSpoiler },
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
export async function fetchGameCatalog(token: string | null): Promise<GameCatalogResponse> {
  const { playedBefore: raw, ...catalog } = await apiRequest<
    Omit<GameCatalogResponse, "playedBefore"> & { playedBefore?: unknown }
  >({ method: "GET", path: "/v1/games/catalog", token });
  const playedBefore = parsePlayedBefore(raw);
  return playedBefore ? { ...catalog, playedBefore } : catalog;
}

export async function fetchGameLeaderboard(
  gameId: string,
  periodKey: string,
  token: string | null,
): Promise<GameLeaderboardResponse> {
  const params = new URLSearchParams({ period: periodKey });
  const board = await apiRequest<GameLeaderboardResponse>({
    method: "GET",
    path: `/v1/games/${gameId}/leaderboard?${params.toString()}`,
    token,
  });
  return { ...board, entries: board.entries.map(parseInvitation) };
}

export function answerScoreInvite(
  id: string,
  periodKey: string,
  scoreValue: number | null,
  accept: boolean,
  token: string | null,
) {
  return apiRequestParsed({
    schema: z.object({ posted: z.literal(accept) }),
    method: "POST",
    path: `/v1/games/score-invites/${id}/answer`,
    token,
    body: { periodKey, scoreValue, accept, offsetMinutes: -new Date().getTimezoneOffset() },
  });
}

export function removeScorePlayer(
  gameId: string,
  periodKey: string,
  ownerId: string,
  playerId: string,
  token: string | null,
) {
  return apiRequestParsed({
    schema: z.object({ ok: z.literal(true) }),
    method: "DELETE",
    path: `/v1/games/${gameId}/scores/${encodeURIComponent(periodKey)}/${ownerId}/players/${playerId}`,
    token,
  });
}

export function inviteScorePlayers(
  gameId: string,
  periodKey: string,
  expectedUpdatedAt: string,
  recipientIds: string[],
  token: string | null,
) {
  return apiRequestParsed({
    schema: z.object({ ok: z.literal(true) }),
    method: "POST",
    path: `/v1/games/${gameId}/scores/${encodeURIComponent(periodKey)}/invitations`,
    body: { recipientIds, expectedUpdatedAt, offsetMinutes: -new Date().getTimezoneOffset() },
    token,
  });
}

export function fetchScoreInviteCandidates(
  gameId: string | null,
  periodKey: string,
  token: string | null,
): Promise<PokesPerson[]> {
  const query = new URLSearchParams({ periodKey });
  if (gameId) query.set("gameId", gameId);
  return apiRequestParsed({
    schema: z.array(
      z.object({
        id: z.string(),
        displayName: z.string().nullable(),
        avatarVersion: z.string().nullable(),
      }),
    ),
    method: "GET",
    path: `/v1/games/score-invite-candidates?${query}`,
    token,
  });
}
