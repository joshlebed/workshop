// Games surface (spec §3, G1a + G2a) — global catalog + "My Games" + scores.
// Legacy leaderboard-list items now map into this catalog through items.game_id,
// but this router still only owns the Games surface tables directly.
// Standings cover `viewer ∪ friends_of(viewer)` (G2a) in the G1a shape.

import { isOfficiallyListed } from "@workshop/shared/gameRegistry";
import type {
  AddGameResponse,
  ChallengeCandidatesResponse,
  ClearGameScoreResponse,
  DiscoveryGame,
  GameCatalogResponse,
  GameDetailResponse,
  GameDiscoveryResponse,
  GameLeaderboardResponse,
  GameNudgeRefusal,
  GameRecognizersResponse,
  GameScore,
  GameStandings,
  GamesResponse,
  MyGame,
  PreviewGameScoreResponse,
  RecognizeGameResponse,
  ScoreConflictDetails,
  ScoreReactionSummary,
  SendGameNudgeResponse,
  SetGameOrderRequest,
  SetGameOrderResponse,
  SetGameScoreSpecResponse,
  SetScoreNoteResponse,
  SetScoreReactionResponse,
  UpsertGameScoreResponse,
} from "@workshop/shared/games";
import {
  hasScoreCredit,
  isReactionEmoji,
  normalizeGameUrl,
  SCORE_CONFLICT_CODE,
  unwrapLinkShim,
} from "@workshop/shared/games";
import { rankEntries } from "@workshop/shared/ranking";
import { parseScoreWithSpec, scoreSpecSchema } from "@workshop/shared/scoreParsing";
import { evaluateSummarySpec, summarySpecSchema } from "@workshop/shared/summarySpec";
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import {
  type DbGameScore,
  gameCodeRevisions,
  gameScoreReactions,
  gameScores,
  gameSpecRevisions,
  games,
  userGames,
  users,
} from "../../db/schema.js";
import { isAdminUser } from "../../lib/admin.js";
import { blockedIdsFor } from "../../lib/blocks.js";
import {
  loadChallengeCandidates,
  loadScoreInviteCandidates,
} from "../../lib/challengeCandidates.js";
import { callerIp } from "../../lib/clientIp.js";
import { getConfig } from "../../lib/config.js";
import {
  containsObjectionableContent,
  OBJECTIONABLE_CONTENT_MESSAGE,
} from "../../lib/contentFilter.js";
import { toIsoString } from "../../lib/dates.js";
import { friendsOf, friendsOfFriends } from "../../lib/friends.js";
import {
  catalogEntryForKey,
  findOrCreateGame,
  type GameMetadataHints,
  normalizeScoreDirection,
} from "../../lib/gameCatalog.js";
import { compileScoreSpec, compileSummarySpec } from "../../lib/gameCode/specCode.js";
import {
  codeParsingModeFor,
  previewScore,
  resolvePostedScore,
  scoreCodeFields,
} from "../../lib/gameCodeService.js";
import { moveUserGamePosition, setUserGameOrder } from "../../lib/gamePositions.js";
import { RECOGNITION_SURFACE_THRESHOLD } from "../../lib/gameRecognition.js";
import {
  loadGameRecognizers,
  recognitionModeFor,
  recognizeGameForUser,
  shadowRecognizePostedScore,
} from "../../lib/gameRecognitionService.js";
import {
  addedGameShape,
  type GameShapeRow,
  gameShapeColumns,
  todayPeriodKey,
  toGameShape,
} from "../../lib/gameShapes.js";
import {
  loadGameStandings,
  loadReactionsForScores,
  loadStandingsByGame,
  loadViewerActivityByGame,
  loadViewerStreaksByGame,
  reactionKey,
} from "../../lib/gameStandings.js";
import { avatarVersionSql } from "../../lib/images.js";
import { countInboxUnread } from "../../lib/inbox.js";
import {
  isNudgeablePeriod,
  loadHomeNudges,
  loadNudgeAllowance,
  loadNudgeState,
  sendGameNudge,
} from "../../lib/nudges.js";
import { notifyScoreSpecTaught } from "../../lib/opsNotifications.js";
import { parseJsonBody } from "../../lib/request.js";
import { err, ok } from "../../lib/response.js";
import { visibleScore } from "../../lib/scoreComments.js";
import { setScoreNoteSchema, validateScoreNote } from "../../lib/scoreNotes.js";
import { periodKeySchema, scoreRawSchema, upsertScoreSchema } from "../../lib/scoreSchemas.js";
import {
  afterScorePosted,
  persistScore,
  ScoreConflictError,
  scoreConflictMessage,
  unpickedReading,
  writeScoreIfCurrent,
} from "../../lib/scoreWrite.js";
import { parseAndValidateUrl } from "../../lib/ssrf-guard.js";
import { teachModeFor } from "../../lib/teach/gate.js";
import { addToMyGames, loadPlayedBefore, restoreToMyGames } from "../../lib/userGames.js";
import { requireAuth } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rate-limit.js";
import { workshopGamesSunset } from "../../middleware/workshop-games-sunset.js";
import { handleScorePreviewV2, handleScoreUpsertV2, registerGameTeachRoutes } from "./gameTeach.js";
import { resolveLinkPreview } from "./link-preview.js";
import { scoreCommentRoutes } from "./scoreComments.js";
import { invitedGamesOutsideLibrary, scoreInviteRoutes } from "./scoreInvites.js";

const addGameSchema = z.object({
  url: z.string().min(1, "url required").max(2000, "url too long"),
});

const setScoreSpecSchema = z.object({
  spec: scoreSpecSchema,
  /**
   * The share the user taught from. The spec must reproduce `expectedValue`
   * on it — a spec that can't parse its own teaching example is never stored.
   */
  exampleRaw: scoreRawSchema,
  expectedValue: z.number().finite(),
  scoreDirection: z.enum(["asc", "desc"]),
  /**
   * Optional taught recap formatter (the display-side twin of `spec`) — see
   * `@workshop/shared/summarySpec`. Must produce a non-empty summary on
   * `exampleRaw`; absent/null clears any previously taught one, so a re-teach
   * never leaves a stale formatter behind a fresh parser.
   */
  summarySpec: summarySpecSchema.nullish(),
});

const recognizeGameSchema = z.object({ text: scoreRawSchema });

const previewScoreSchema = z.object({ scoreRaw: scoreRawSchema });

const moveGameSchema = z.object({
  beforeGameId: z.union([z.string().uuid(), z.null()]).optional(),
  afterGameId: z.union([z.string().uuid(), z.null()]).optional(),
});

const setGameOrderSchema = z.object({
  gameIds: z.array(z.string().uuid()).min(1).max(2000),
}) satisfies z.ZodType<SetGameOrderRequest>;

/** `position` is a Postgres `integer`; `addedAt` is the removed row's own date. */
const restoreGameSchema = z.object({
  position: z.number().int().min(-2147483648).max(2147483647).nullable(),
  addedAt: z.string().datetime({ offset: true }),
});

const reactionEmojiSchema = z.object({
  emoji: z.string().trim().min(1).max(32).refine(isReactionEmoji, "invalid reaction emoji"),
});

const uuidSchema = z.string().uuid();

/** A real calendar day (`0000-00-00` and `2026-02-31` are shaped like one but fail a `::date` cast). */
const dayKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.getUTCFullYear() > 0 && d.toISOString().startsWith(s);
  }, "not a calendar day");

function toScoreShape(row: {
  gameId: string;
  userId: string;
  periodKey: string;
  scoreValue: string | null;
  scoreRaw: string;
  parseStatus: string | null;
  scoreSummary: string | null;
  note?: string | null;
  noteSpoiler?: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
}): GameScore {
  return {
    gameId: row.gameId,
    userId: row.userId,
    periodKey: row.periodKey,
    scoreValue: row.scoreValue === null ? null : Number(row.scoreValue),
    scoreRaw: row.scoreRaw,
    ...scoreCodeFields(row),
    note: row.note ?? null,
    ...(row.noteSpoiler && { noteSpoiler: true }),
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

export const gameRoutes = new Hono();

// Flag gate (spec §3: "flag-gated; never touches the old surface"). 404 —
// not 403 — so the surface is indistinguishable from absent when off.
gameRoutes.use("*", async (c, next) => {
  const config = getConfig();
  if (!config.isLocal && !config.gamesEnabled) {
    return err(c, "NOT_FOUND", "not found");
  }
  await next();
});
// Workshop → HighScore cutover: Workshop clients get 410 from the sunset date.
gameRoutes.use("*", workshopGamesSunset());
gameRoutes.use("*", requireAuth);
gameRoutes.route("/", scoreCommentRoutes);
gameRoutes.route("/", scoreInviteRoutes);

gameRoutes.get("/", async (c) => {
  const userId = c.get("userId");
  const periodRaw = c.req.query("period");
  let periodKey = todayPeriodKey();
  if (periodRaw !== undefined) {
    const parsed = periodKeySchema.safeParse(periodRaw);
    if (!parsed.success) return err(c, "VALIDATION", "invalid period");
    periodKey = parsed.data;
  }

  const db = getDb();
  const [rows, outsideLibrary] = await Promise.all([
    db
      .select({
        game: gameShapeColumns,
        position: userGames.position,
        addedAt: userGames.addedAt,
      })
      .from(userGames)
      .innerJoin(games, eq(games.id, userGames.gameId))
      .where(eq(userGames.userId, userId))
      .orderBy(
        sql`${userGames.position} ASC NULLS LAST`,
        asc(userGames.addedAt),
        asc(userGames.gameId),
      ),
    invitedGamesOutsideLibrary(userId, periodKey),
  ]);
  const gameIds = rows.map((r) => r.game.id);
  const boardIds = gameIds.concat(outsideLibrary.map((g) => g.id));
  const [standingsByGame, streaksByGame, activityByGame, pokes] = await Promise.all([
    loadStandingsByGame(userId, boardIds, periodKey),
    loadViewerStreaksByGame(userId, gameIds, periodKey),
    loadViewerActivityByGame(userId, gameIds, periodKey),
    loadHomePokes(userId, periodKey),
  ]);

  const teachOn = teachModeFor(userId) === "on";
  function standingsFor(game: GameShapeRow): GameStandings {
    const entries = rankEntries(
      standingsByGame.get(game.id) ?? [],
      normalizeScoreDirection(game.scoreDirection),
    );
    return {
      periodKey,
      entries,
      viewerHasPlayed: entries.some((e) => hasScoreCredit(e, userId)),
      viewerStreak: streaksByGame.get(game.id) ?? 0,
    };
  }
  const invitedGames = outsideLibrary
    .map((game) => ({ gameId: game.id, game: toGameShape(game), standings: standingsFor(game) }))
    .filter((g) => g.standings.entries.some((e) => e.inviteId));
  const myGames: MyGame[] = rows.map((r) => {
    const activity = activityByGame.get(r.game.id);
    return {
      gameId: r.game.id,
      position: r.position,
      addedAt: toIsoString(r.addedAt),
      game: toGameShape(r.game),
      standings: standingsFor(r.game),
      recentScoreCount: activity?.recentScoreCount ?? 0,
      lastPlayedOn: activity?.lastPlayedOn ?? null,
      ...(pokes.nudges
        ? {
            nudgedUserIds: pokes.nudges.nudgedByGame.get(r.game.id) ?? [],
            challengedUserIds: pokes.nudges.challengedByGame.get(r.game.id) ?? [],
          }
        : {}),
    };
  });

  const response: GamesResponse = {
    periodKey,
    games: myGames,
    capabilities: {
      recognition: recognitionModeFor(userId) === "on",
      codeParsing: codeParsingModeFor(userId) === "on",
      teach: teachOn,
    },
    inboxUnread: pokes.inboxUnread,
    ...(invitedGames.length && { invitedGames }),
  };
  if (pokes.nudges) response.nudges = pokes.nudges.allowance;
  return ok(c, response);
});

/**
 * Poke state for the Games home: the inbox badge, and on a current day the
 * allowance plus who was nudged in each game. A few aggregate reads for the
 * whole day, never one per game.
 */
async function loadHomePokes(userId: string, periodKey: string) {
  const [nudges, inboxUnread] = await Promise.all([
    isNudgeablePeriod(periodKey) ? loadHomeNudges(userId, periodKey) : null,
    countInboxUnread(userId),
  ]);
  return { nudges, inboxUnread };
}

/**
 * GET /v1/games/discovery (G2a) — games my friends play, each with which
 * friends play it, ranked by how many friends play each. By default the feed
 * omits games I already added (it's the "what could I add" list). `?includeOwned=1`
 * keeps owned games in the ranked list (tagged `inMyGames`, sorted after every
 * addable game) so the + add-game sheet can show the *full* picture of what my
 * friends play, not just the addable remainder — the common case (you already
 * play everything your friends do) otherwise renders an empty suggestions
 * section. `?friend=<userId>` narrows
 * to one friend and 404s for anyone who isn't a friend (a non-friend must not be
 * able to probe whether the id plays anything). Registered before the
 * `/:id` routes so the literal path isn't shadowed.
 */
gameRoutes.get("/discovery", async (c) => {
  const userId = c.get("userId");
  const friendIds = await friendsOf(userId);

  const friendFilter = c.req.query("friend");
  let scopedFriendIds = friendIds;
  let scopedFriendId: string | undefined;
  if (friendFilter !== undefined) {
    const parsed = uuidSchema.safeParse(friendFilter);
    if (!parsed.success || !friendIds.includes(parsed.data)) {
      return err(c, "NOT_FOUND", "friend not found");
    }
    scopedFriendIds = [parsed.data];
    scopedFriendId = parsed.data;
  }

  // `?users=a,b,c` — rank games across an explicit set of people: friends
  // and friends-of-friends (the post-accept onboarding ranks the new friend's
  // games together with the mutuals just requested, before those requests
  // are accepted). The same visibility rule as a profile: a stranger with no
  // mutual friends 404s, so the endpoint can't be used to probe their games.
  const usersFilter = c.req.query("users");
  if (usersFilter !== undefined) {
    const ids = [
      ...new Set(
        usersFilter
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    if (
      ids.length === 0 ||
      ids.length > 20 ||
      !ids.every((id) => uuidSchema.safeParse(id).success)
    ) {
      return err(c, "VALIDATION", "users must be 1–20 user ids");
    }
    const friendSet = new Set(friendIds);
    const unknown = ids.filter((id) => !friendSet.has(id));
    if (unknown.length > 0) {
      const mutuals = await friendsOfFriends(userId, friendIds, await blockedIdsFor(userId));
      if (!unknown.every((id) => mutuals.has(id))) return err(c, "NOT_FOUND", "user not found");
    }
    scopedFriendIds = ids;
    scopedFriendId = undefined;
  }

  const includeOwnedFlag = c.req.query("includeOwned");
  const includeOwned = includeOwnedFlag === "1" || includeOwnedFlag === "true";

  const db = getDb();

  // For the single-friend form, also report how many games that friend has
  // total — the UI uses it to distinguish "friend has no games" from "friend
  // has games but you already have them all" (both leave `games` empty below).
  const friendGameCount =
    scopedFriendId === undefined
      ? undefined
      : ((
          await db
            .select({ n: sql<number>`count(*)::int` })
            .from(userGames)
            .where(eq(userGames.userId, scopedFriendId))
        )[0]?.n ?? 0);

  // `exactOptionalPropertyTypes` — only attach friendGameCount when defined.
  const countField = friendGameCount === undefined ? {} : { friendGameCount };

  if (scopedFriendIds.length === 0) {
    const response: GameDiscoveryResponse = { games: [], ...countField };
    return ok(c, response);
  }

  // For the includeOwned feed we need the viewer's owned game-id set in hand to
  // tag each row; the default feed keeps the SQL subquery filter (byte-identical
  // to before, and sidesteps any empty-array edge case).
  let ownedIds: Set<string> | null = null;
  let friendGamesWhere = and(
    inArray(userGames.userId, scopedFriendIds),
    notInArray(
      userGames.gameId,
      db.select({ gameId: userGames.gameId }).from(userGames).where(eq(userGames.userId, userId)),
    ),
  );
  if (includeOwned) {
    const owned = await db
      .select({ gameId: userGames.gameId })
      .from(userGames)
      .where(eq(userGames.userId, userId));
    ownedIds = new Set(owned.map((r) => r.gameId));
    friendGamesWhere = inArray(userGames.userId, scopedFriendIds);
  }

  const rows = await db
    .select({
      game: gameShapeColumns,
      friendId: userGames.userId,
      displayName: users.displayName,
      addedAt: userGames.addedAt,
      position: userGames.position,
    })
    .from(userGames)
    .innerJoin(games, eq(games.id, userGames.gameId))
    .leftJoin(users, eq(users.id, userGames.userId))
    .where(friendGamesWhere)
    .orderBy(
      sql`${userGames.position} asc nulls last`,
      asc(userGames.addedAt),
      asc(userGames.gameId),
    );

  const byGame = new Map<string, DiscoveryGame>();
  for (const r of rows) {
    const entry = byGame.get(r.game.id) ?? {
      game: toGameShape(r.game),
      friends: [],
      inMyGames: ownedIds?.has(r.game.id) ?? false,
    };
    entry.friends.push({ userId: r.friendId, displayName: r.displayName });
    byGame.set(r.game.id, entry);
  }
  // Addable games first — owned rows (includeOwned feed only) sink to the
  // bottom so the add-game sheet leads with what the user can actually add.
  // Single-friend form (`?friend=`): keep that friend's own home order — the
  // rows arrive position-ASC (nulls last, then added_at), and Map insertion
  // order preserves it, so the "Josh plays these" picker mirrors Josh's list.
  // All-friends feed: most-played-among-friends first; stable tiebreak on title.
  const discovered = [...byGame.values()].sort(
    (a, b) =>
      Number(a.inMyGames) - Number(b.inMyGames) ||
      (scopedFriendId === undefined
        ? b.friends.length - a.friends.length || a.game.title.localeCompare(b.game.title)
        : 0),
  );

  const response: GameDiscoveryResponse = { games: discovered, ...countField };
  return ok(c, response);
});

/**
 * GET /v1/games/catalog — the official catalog (the Catalog tab): every game
 * an operator has listed (`isOfficiallyListed`: catalog registry games plus
 * the reviewed `OFFICIAL_CATALOG_EXTRAS`), each with a platform-wide
 * `playerCount` and whether it's already in My Games. Names nobody — the
 * privacy page promises no global leaderboard — and never lists an
 * unreviewed user-added URL (that is the content gate). Most played first;
 * the client groups by game type. `playedBefore` is the caller's own past
 * games (scores kept, not in My Games), the one place an unlisted game can
 * appear: only to the player who posted to it. Registered before the `/:id` routes so the
 * literal path isn't shadowed.
 */
gameRoutes.get("/catalog", async (c) => {
  const userId = c.get("userId");
  const db = getDb();

  const playerCount = sql<number>`count(${userGames.userId})::int`;
  const allGames = await db
    .select({ game: gameShapeColumns, playerCount })
    .from(games)
    .leftJoin(userGames, eq(userGames.gameId, games.id))
    .groupBy(games.id)
    .orderBy(desc(playerCount), asc(games.title), asc(games.id));

  const owned = await db
    .select({ gameId: userGames.gameId })
    .from(userGames)
    .where(eq(userGames.userId, userId));
  const ownedIds = new Set(owned.map((r) => r.gameId));

  const response: GameCatalogResponse = {
    games: allGames
      .filter((r) => isOfficiallyListed(r.game))
      .map((r) => ({
        game: toGameShape(r.game),
        playerCount: r.playerCount,
        inMyGames: ownedIds.has(r.game.id),
      })),
    playedBefore: await loadPlayedBefore(userId),
  };
  return ok(c, response);
});

/**
 * Best-effort display metadata for a brand-new catalog row — the same
 * SSRF-guarded, 7-day-cached link-preview pipeline the Lists tab uses for
 * item thumbnails. Only invoked when the URL doesn't match an existing games
 * row (lazy hints), and failure just falls back to hostname title + Google
 * favicon, so adding a game never breaks on a slow/blocked site.
 */
async function previewHintsFor(
  rawUrl: string,
  normalizedUrl: string,
): Promise<GameMetadataHints | null> {
  try {
    // normalizeGameUrl accepts scheme-less input ("wordle.com"); re-add the
    // scheme before SSRF validation.
    const withScheme = /^https?:\/\//i.test(rawUrl.trim())
      ? rawUrl.trim()
      : `https://${normalizedUrl}`;
    const preview = await resolveLinkPreview(parseAndValidateUrl(withScheme));
    return { title: preview.title, siteName: preview.siteName, iconUrl: preview.favicon };
  } catch {
    return null;
  }
}

gameRoutes.post(
  "/",
  rateLimit({
    family: "v1.games.add",
    limit: 60,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const parsed = await parseJsonBody(c, addGameSchema);
    if (!parsed.ok) return parsed.response;

    // A link opened from Facebook/Instagram arrives wrapped in Meta's redirect
    // shim; identify + preview the real destination, not the shim.
    const inputUrl = unwrapLinkShim(parsed.data.url);
    const normalized = inputUrl ? normalizeGameUrl(inputUrl) : null;
    if (!inputUrl || !normalized) {
      return err(c, "VALIDATION", "url is not a valid http(s) game URL");
    }

    const game = await findOrCreateGame(inputUrl, normalized, getDb(), () =>
      previewHintsFor(inputUrl, normalized),
    );
    const membership = await addToMyGames(userId, game.id);

    const response: AddGameResponse = addedGameShape(game, membership);
    return ok(c, response, 201);
  },
);

/**
 * POST /v1/games/recognize — which game is this pasted/shared text a score
 * for? The paste sheet and share flow call it to offer "Detected <game> score
 * — post?". Answers only when recognition is confident enough to show the
 * user; anything else (including Jev being slow or down) is `match: null`,
 * and the caller falls back to its own registry detection. 404 unless
 * recognition is on for the caller (`recognitionModeFor`); clients check
 * `capabilities.recognition` on `GET /v1/games` instead of probing for it.
 */
gameRoutes.post(
  "/recognize",
  rateLimit({
    family: "v1.games.recognize",
    limit: 60,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    if (recognitionModeFor(userId) !== "on") return err(c, "NOT_FOUND", "not found");
    const parsed = await parseJsonBody(c, recognizeGameSchema);
    if (!parsed.ok) return parsed.response;

    const { result, match } = await recognizeGameForUser(userId, parsed.data.text);
    const response: RecognizeGameResponse = {
      match:
        result && match && result.confidence >= RECOGNITION_SURFACE_THRESHOLD
          ? {
              game: toGameShape(match.game),
              inMyGames: match.inMyGames,
              confidence: result.confidence,
              method: result.method,
            }
          : null,
    };
    return ok(c, response);
  },
);

/**
 * GET /v1/games/recognizers — the recognition evidence for the caller's My
 * Games (and no other game), for the client to keep on the device and run
 * itself (`recognizeWithRecognizers` in `@workshop/shared/gameRecognition`),
 * so the share flow names the game — and, where a recognizer carries the
 * game's reviewed parse code, reads its score — before any request returns.
 * It carries no score text, and the reading that is stored is still made
 * here, by the preview and the post. Same gate as `/recognize` — 404 unless recognition is on for the
 * caller. Registered before the `/:id` routes so the literal path isn't
 * shadowed.
 */
gameRoutes.get(
  "/recognizers",
  rateLimit({
    family: "v1.games.recognizers",
    limit: 30,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    if (recognitionModeFor(userId) !== "on") return err(c, "NOT_FOUND", "not found");
    const response: GameRecognizersResponse = {
      recognizers: await loadGameRecognizers(userId),
      generatedAt: new Date().toISOString(),
    };
    return ok(c, response);
  },
);

/**
 * PUT /v1/games/order — save the whole order of My Games in one call (Manage
 * library's "Use as my order" and its Undo). A list that no longer matches the
 * library still saves: see `SetGameOrderRequest`. Registered before the `/:id`
 * routes so the literal path isn't shadowed.
 */
gameRoutes.put(
  "/order",
  rateLimit({
    family: "v1.games.order",
    limit: 60,
    windowSec: 60,
    key: (c) => c.get("userId") ?? callerIp(c),
  }),
  async (c) => {
    const parsed = await parseJsonBody(c, setGameOrderSchema);
    if (!parsed.ok) return parsed.response;
    const response: SetGameOrderResponse = {
      gameIds: await setUserGameOrder(c.get("userId"), parsed.data.gameIds, getDb()),
    };
    return ok(c, response);
  },
);

gameRoutes.delete("/:id", async (c) => {
  const userId = c.get("userId");
  const gameId = uuidSchema.safeParse(c.req.param("id"));
  if (!gameId.success) return err(c, "NOT_FOUND", "game not found");

  const db = getDb();
  // Removes only my user_games row — the global catalog row and my historical
  // scores stay (re-adding the game brings the history back).
  await db
    .delete(userGames)
    .where(and(eq(userGames.userId, userId), eq(userGames.gameId, gameId.data)));
  return ok(c, { ok: true });
});

/**
 * POST /v1/games/:id/restore — undo a removal: the game goes back into My
 * Games at the position and with the date added its removed row had. Any
 * game can be restored (membership is not secret and a plain add reaches the
 * same state); an existing membership is returned unchanged.
 */
gameRoutes.post(
  "/:id/restore",
  rateLimit({
    family: "v1.games.restore",
    limit: 60,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const gameId = uuidSchema.safeParse(c.req.param("id"));
    if (!gameId.success) return err(c, "NOT_FOUND", "game not found");

    const parsed = await parseJsonBody(c, restoreGameSchema);
    if (!parsed.ok) return parsed.response;

    const db = getDb();
    const [game] = await db
      .select(gameShapeColumns)
      .from(games)
      .where(eq(games.id, gameId.data))
      .limit(1);
    if (!game) return err(c, "NOT_FOUND", "game not found");

    const membership = await restoreToMyGames(
      userId,
      game.id,
      { position: parsed.data.position, addedAt: new Date(parsed.data.addedAt) },
      db,
    );
    const response: AddGameResponse = {
      game: toGameShape(game),
      userGame: {
        gameId: game.id,
        position: membership.position,
        addedAt: toIsoString(membership.addedAt),
      },
    };
    return ok(c, response);
  },
);

gameRoutes.post(
  "/:id/move",
  rateLimit({
    family: "v1.games.move",
    limit: 240,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const gameId = uuidSchema.safeParse(c.req.param("id"));
    if (!gameId.success) return err(c, "NOT_FOUND", "game not found");

    const parsed = await parseJsonBody(c, moveGameSchema);
    if (!parsed.ok) return parsed.response;

    const db = getDb();
    const [mine] = await db
      .select({ gameId: userGames.gameId })
      .from(userGames)
      .where(and(eq(userGames.userId, userId), eq(userGames.gameId, gameId.data)))
      .limit(1);
    if (!mine) return err(c, "NOT_FOUND", "game not in your list");

    const result = await moveUserGamePosition({
      userId,
      gameId: gameId.data,
      beforeGameId: parsed.data.beforeGameId ?? null,
      afterGameId: parsed.data.afterGameId ?? null,
      db,
    });
    return ok(c, { position: result.position, rebalanced: result.rebalanced });
  },
);

gameRoutes.put(
  "/:id/scores",
  rateLimit({
    family: "v1.games.scores.upsert",
    limit: 60,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const gameId = uuidSchema.safeParse(c.req.param("id"));
    if (!gameId.success) return err(c, "NOT_FOUND", "game not found");
    // Teach v2 callers post through the code-parsing write path (edge-input
    // gate, status / source / parser version, optional pick).
    if (teachModeFor(userId) === "on") return handleScoreUpsertV2(c, gameId.data);

    const parsed = await parseJsonBody(c, upsertScoreSchema);
    if (!parsed.ok) return parsed.response;
    // Guideline 1.2: the pasted share text is shown verbatim to friends.
    if (containsObjectionableContent(parsed.data.scoreRaw)) {
      return err(c, "VALIDATION", OBJECTIONABLE_CONTENT_MESSAGE, { code: "OBJECTIONABLE_CONTENT" });
    }
    const note = parsed.data.note === undefined ? undefined : validateScoreNote(parsed.data.note);
    if (note && !note.ok) return err(c, "VALIDATION", note.message, { code: note.code });
    const noteChange = note
      ? ({
          kind: "set",
          note: note.note,
          noteSpoiler: !!note.note && !!parsed.data.noteSpoiler,
        } as const)
      : ({ kind: "keep" } as const);

    const db = getDb();
    const [game] = await db.select().from(games).where(eq(games.id, gameId.data)).limit(1);
    if (!game) return err(c, "NOT_FOUND", "game not found");

    const entrySource = parsed.data.entrySource ?? null;
    let row: DbGameScore;
    try {
      // Optional precondition (`writeScoreIfCurrent`): a post based on a
      // revision that has since changed is refused before it parses anything.
      row = await writeScoreIfCurrent(
        {
          userId,
          gameId: game.id,
          periodKey: parsed.data.periodKey,
          expectedUpdatedAt: parsed.data.expectedUpdatedAt,
          intent: { scoreRaw: parsed.data.scoreRaw, note: noteChange },
        },
        async (guard) => {
          if (guard && "replay" in guard) return guard.replay;
          // Legacy parser, stored game code, or both — decided by the caller's
          // code-parsing mode. Bounded and fail-soft: a slow or broken parser
          // makes the score `failed`, never the request.
          const scored = await resolvePostedScore({
            userId,
            game,
            periodKey: parsed.data.periodKey,
            scoreRaw: parsed.data.scoreRaw,
          });
          // One write path with teach v2 (`lib/scoreWrite.ts`): every reading
          // column on every post, so a re-post under a different mode leaves
          // nothing behind.
          return persistScore(
            {
              userId,
              gameId: game.id,
              periodKey: parsed.data.periodKey,
              scoreRaw: parsed.data.scoreRaw,
              reading: unpickedReading(scored),
              inviteeIds: parsed.data.invitations?.recipientIds,
              shareNote: parsed.data.invitations?.shareNote,
              entrySource,
              note: noteChange,
            },
            db,
            guard,
          );
        },
        db,
      );
    } catch (error) {
      if (!(error instanceof ScoreConflictError)) throw error;
      const details: ScoreConflictDetails = {
        code: SCORE_CONFLICT_CODE,
        current: error.current ? toScoreShape(error.current) : null,
      };
      return err(c, "CONFLICT", scoreConflictMessage(game.title), details);
    }
    // Share-sheet marker, first-score milestones, My Games — insert-only, so
    // a retried post changes nothing.
    const { membership } = await afterScorePosted({ row, entrySource });
    // Shadow-mode recognition: logs what it would have detected for this
    // paste. No-op unless the flag is `shadow` (with it `on`, the preview the
    // client showed already logged the real decision, and a post should not
    // pay for a second one). Awaited (Lambda freezes anything left running)
    // but bounded: it can neither fail the post nor hold this response for
    // more than SHADOW_BUDGET_MS.
    await shadowRecognizePostedScore({
      userId,
      gameId: game.id,
      periodKey: parsed.data.periodKey,
      scoreRaw: parsed.data.scoreRaw,
    });

    const response: UpsertGameScoreResponse = {
      ...(parsed.data.invitations && {
        standings: await loadGameStandings(userId, game, parsed.data.periodKey),
      }),
      ...(membership.created ? { added: addedGameShape(game, membership) } : {}),
      score: toScoreShape(row),
    };
    return ok(c, response);
  },
);

/**
 * POST /v1/games/:id/scores/preview — what posting this text to this game
 * would store, without storing it: the paste sheet's "Score: 280" / "no
 * result" / "couldn't read this". Runs the same stored code, under the same
 * budget, as the real post. 404 unless code parsing is on for the caller
 * (`codeParsingModeFor`); clients check `capabilities.codeParsing` on
 * `GET /v1/games` instead of probing for it.
 */
gameRoutes.post(
  "/:id/scores/preview",
  rateLimit({
    family: "v1.games.scores.preview",
    limit: 120,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const gameId = uuidSchema.safeParse(c.req.param("id"));
    if (!gameId.success) return err(c, "NOT_FOUND", "game not found");
    // Teach v2 callers get the same preview plus candidates, any wrong-game
    // match and any same-text day, behind the edge-input gate.
    if (teachModeFor(userId) === "on") return handleScorePreviewV2(c, gameId.data);
    if (codeParsingModeFor(userId) !== "on") return err(c, "NOT_FOUND", "not found");
    const parsed = await parseJsonBody(c, previewScoreSchema);
    if (!parsed.ok) return parsed.response;

    const db = getDb();
    const [game] = await db.select().from(games).where(eq(games.id, gameId.data)).limit(1);
    if (!game) return err(c, "NOT_FOUND", "game not found");

    const response: PreviewGameScoreResponse = {
      preview: await previewScore(game, parsed.data.scoreRaw),
    };
    return ok(c, response);
  },
);

/**
 * DELETE /v1/games/:id/scores/:periodKey — clear the caller's own score for one
 * game on one day. Idempotent (clearing an absent score still 200s) and scoped
 * to the caller, so it can't touch anyone else's row. Reactions on the score
 * cascade away via the composite FK. The game stays in My Games and other days'
 * scores are untouched — removing the game itself is the separate DELETE /:id.
 * The response carries the day's standings without the row, so the board can
 * show them without waiting on a refetch.
 */
gameRoutes.delete(
  "/:id/scores/:periodKey",
  rateLimit({
    family: "v1.games.scores.delete",
    limit: 60,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const gameId = uuidSchema.safeParse(c.req.param("id"));
    if (!gameId.success) return err(c, "NOT_FOUND", "game not found");
    const periodKey = periodKeySchema.safeParse(c.req.param("periodKey"));
    if (!periodKey.success) return err(c, "VALIDATION", "invalid period");

    const db = getDb();
    await db
      .delete(gameScores)
      .where(
        and(
          eq(gameScores.gameId, gameId.data),
          eq(gameScores.userId, userId),
          eq(gameScores.periodKey, periodKey.data),
        ),
      );

    const [game] = await db
      .select({ id: games.id, scoreDirection: games.scoreDirection })
      .from(games)
      .where(eq(games.id, gameId.data))
      .limit(1);
    const response: ClearGameScoreResponse = { ok: true };
    if (game) response.standings = await loadGameStandings(userId, game, periodKey.data);
    return ok(c, response);
  },
);

/**
 * PUT /v1/games/:id/scores/:periodKey/note — set or clear the caller's note on
 * their own score for that day (`{ note: string | null }`; blank clears).
 * Rules in `lib/scoreNotes.ts`. 404 when the caller has no score there: a note
 * belongs to a score. Touches only `note` — not the score, not `updated_at`
 * (the row's "posted 3h ago"), and a later re-post keeps it.
 */
gameRoutes.put(
  "/:id/scores/:periodKey/note",
  rateLimit({
    family: "v1.games.scores.note",
    limit: 60,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const gameId = uuidSchema.safeParse(c.req.param("id"));
    if (!gameId.success) return err(c, "NOT_FOUND", "score not found");
    const periodKey = periodKeySchema.safeParse(c.req.param("periodKey"));
    if (!periodKey.success) return err(c, "VALIDATION", "invalid period");
    const parsed = await parseJsonBody(c, setScoreNoteSchema);
    if (!parsed.ok) return parsed.response;

    const result = validateScoreNote(parsed.data.note);
    if (!result.ok) return err(c, "VALIDATION", result.message, { code: result.code });

    const db = getDb();
    const [row] = await db
      .update(gameScores)
      .set({ note: result.note, noteSpoiler: !!result.note && !!parsed.data.noteSpoiler })
      .where(
        and(
          eq(gameScores.gameId, gameId.data),
          eq(gameScores.userId, userId),
          eq(gameScores.periodKey, periodKey.data),
        ),
      )
      .returning({ note: gameScores.note, noteSpoiler: gameScores.noteSpoiler });
    if (!row) return err(c, "NOT_FOUND", "score not found");

    const response: SetScoreNoteResponse = {
      note: row.note,
      ...(row.noteSpoiler && { noteSpoiler: true }),
    };
    return ok(c, response);
  },
);

gameRoutes.get("/:id/leaderboard", async (c) => {
  const userId = c.get("userId");
  const gameId = uuidSchema.safeParse(c.req.param("id"));
  if (!gameId.success) return err(c, "NOT_FOUND", "game not found");

  const periodRaw = c.req.query("period");
  let periodKey = todayPeriodKey();
  if (periodRaw !== undefined) {
    const parsed = periodKeySchema.safeParse(periodRaw);
    if (!parsed.success) return err(c, "VALIDATION", "invalid period");
    periodKey = parsed.data;
  }

  const db = getDb();
  const [game] = await db.select().from(games).where(eq(games.id, gameId.data)).limit(1);
  if (!game) return err(c, "NOT_FOUND", "game not found");

  const byGame = await loadStandingsByGame(userId, [game.id], periodKey);
  const entries = rankEntries(
    byGame.get(game.id) ?? [],
    normalizeScoreDirection(game.scoreDirection),
  );

  const response: GameLeaderboardResponse = { gameId: game.id, periodKey, entries };
  // Nudging is offered once the viewer has played, and only for a current day.
  if (isNudgeablePeriod(periodKey) && entries.some((e) => hasScoreCredit(e, userId))) {
    const friends = new Set(await friendsOf(userId));
    response.nudges = await loadNudgeState(
      userId,
      game.id,
      periodKey,
      entries
        .filter((e) => !hasScoreCredit(e, userId))
        .flatMap((e) => [e.userId, ...(e.playedWith ?? []).map((p) => p.userId)])
        .filter((id) => friends.has(id)),
    );
  }
  return ok(c, response);
});

const sendNudgeSchema = z.object({ userId: uuidSchema, periodKey: periodKeySchema });

const NUDGE_REFUSALS: Record<GameNudgeRefusal, string> = {
  not_played: "Post your score before poking a friend.",
  already_nudged: "You already poked them on this game today.",
  daily_limit: "You're out of pokes for today.",
};

/**
 * POST /v1/games/:id/nudges — poke a friend who has also played this game on
 * `periodKey`, or challenge one who has not (with or without a score of your
 * own). Rules live in `lib/nudges.ts`. A non-friend 404s like a missing user
 * so the endpoint can't probe.
 */
gameRoutes.post("/:id/nudges", async (c) => {
  const userId = c.get("userId");
  const gameId = uuidSchema.safeParse(c.req.param("id"));
  if (!gameId.success) return err(c, "NOT_FOUND", "game not found");
  const parsed = await parseJsonBody(c, sendNudgeSchema);
  if (!parsed.ok) return parsed.response;
  const { userId: recipientId, periodKey } = parsed.data;
  if (recipientId === userId) return err(c, "VALIDATION", "you can't poke yourself");
  if (!isNudgeablePeriod(periodKey)) return err(c, "VALIDATION", "pokes are for today only");

  const [game] = await getDb()
    .select({
      id: games.id,
      title: games.title,
      scoreUnit: games.scoreUnit,
      gameKey: games.gameKey,
    })
    .from(games)
    .where(eq(games.id, gameId.data))
    .limit(1);
  if (!game) return err(c, "NOT_FOUND", "game not found");

  const result = await sendGameNudge(userId, recipientId, game, periodKey);
  if (!result.ok) {
    if (result.reason === "not_found") return err(c, "NOT_FOUND", "friend not found");
    return err(
      c,
      result.reason === "daily_limit" ? "RATE_LIMITED" : "CONFLICT",
      NUDGE_REFUSALS[result.reason],
      { reason: result.reason },
    );
  }
  const response: SendGameNudgeResponse = {
    nudges: await loadNudgeState(userId, game.id, periodKey, [recipientId]),
    kind: result.kind,
  };
  return ok(c, response, 201);
});

const inviteCandidatesQuery = z.object({ gameId: uuidSchema.optional(), periodKey: dayKeySchema });

gameRoutes.get("/score-invite-candidates", async (c) => {
  const query = inviteCandidatesQuery.safeParse(c.req.query());
  if (!query.success) return err(c, "VALIDATION", "invalid gameId or periodKey");
  const { gameId, periodKey } = query.data;
  return ok(c, await loadScoreInviteCandidates(c.get("userId"), gameId ?? null, periodKey));
});

/**
 * GET /v1/games/:id/challenge-candidates?periodKey= — who the challenge menu
 * lists (`lib/challengeCandidates.ts`) and the viewer's allowance for the day.
 * The list is the viewer's own friends; sending applies its own rules.
 */
gameRoutes.get("/:id/challenge-candidates", async (c) => {
  const userId = c.get("userId");
  const gameId = uuidSchema.safeParse(c.req.param("id"));
  if (!gameId.success) return err(c, "NOT_FOUND", "game not found");
  const periodRaw = c.req.query("periodKey");
  let periodKey = todayPeriodKey();
  if (periodRaw !== undefined) {
    // A calendar day: the 30-day counts do date arithmetic on it.
    const parsed = dayKeySchema.safeParse(periodRaw);
    if (!parsed.success) return err(c, "VALIDATION", "invalid periodKey");
    periodKey = parsed.data;
  }

  const [game] = await getDb()
    .select({ id: games.id })
    .from(games)
    .where(eq(games.id, gameId.data))
    .limit(1);
  if (!game) return err(c, "NOT_FOUND", "game not found");

  const [sections, allowance] = await Promise.all([
    loadChallengeCandidates(userId, game.id, periodKey),
    loadNudgeAllowance(userId, periodKey),
  ]);
  const response: ChallengeCandidatesResponse = {
    gameId: game.id,
    periodKey,
    ...sections,
    allowance,
  };
  return ok(c, response);
});

/** Viewer-relative reaction summary for one score (drives the PUT/DELETE echo). */
async function reactionsForOneScore(
  viewerId: string,
  gameId: string,
  scoreUserId: string,
  periodKey: string,
): Promise<ScoreReactionSummary[]> {
  const byScore = await loadReactionsForScores(viewerId, [gameId], periodKey);
  return byScore.get(reactionKey(gameId, scoreUserId)) ?? [];
}

/**
 * PUT /v1/games/:id/reactions/:periodKey/:scoreUserId (G2c) — set or replace
 * the viewer's emoji reaction on a friend's score. One reaction per reactor per
 * score (tapback): re-reacting upserts the emoji. Gated to the friend graph and
 * to a real score — a stranger or a missing score both 404 so the endpoint
 * can't probe. Reacting to your own score is rejected outright.
 */
gameRoutes.put(
  "/:id/reactions/:periodKey/:scoreUserId",
  rateLimit({
    family: "v1.games.reactions.set",
    limit: 120,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const gameId = uuidSchema.safeParse(c.req.param("id"));
    if (!gameId.success) return err(c, "NOT_FOUND", "game not found");
    const scoreUserId = uuidSchema.safeParse(c.req.param("scoreUserId"));
    if (!scoreUserId.success) return err(c, "NOT_FOUND", "score not found");
    const periodKey = periodKeySchema.safeParse(c.req.param("periodKey"));
    if (!periodKey.success) return err(c, "VALIDATION", "invalid period");

    const parsed = await parseJsonBody(c, reactionEmojiSchema);
    if (!parsed.ok) return parsed.response;

    if (scoreUserId.data === userId) {
      return err(c, "VALIDATION", "you can't react to your own score");
    }
    const score = await visibleScore(userId, gameId.data, periodKey.data, scoreUserId.data);
    if (!score) return err(c, "NOT_FOUND", "score not found");
    if (score.credited) return err(c, "VALIDATION", "you can't react to your own score");
    const db = getDb();
    const now = new Date();
    await db
      .insert(gameScoreReactions)
      .values({
        gameId: gameId.data,
        periodKey: periodKey.data,
        scoreUserId: score.ownerId,
        reactorUserId: userId,
        emoji: parsed.data.emoji,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          gameScoreReactions.gameId,
          gameScoreReactions.periodKey,
          gameScoreReactions.scoreUserId,
          gameScoreReactions.reactorUserId,
        ],
        set: { emoji: parsed.data.emoji, updatedAt: now },
      });

    const reactions = await reactionsForOneScore(
      userId,
      gameId.data,
      score.ownerId,
      periodKey.data,
    );
    const response: SetScoreReactionResponse = { reactions };
    return ok(c, response);
  },
);

/**
 * DELETE /v1/games/:id/reactions/:periodKey/:scoreUserId — clear the viewer's
 * reaction on a score. Only ever touches the caller's own row, so it needs no
 * friendship/score checks; a no-op when nothing was reacted.
 */
gameRoutes.delete("/:id/reactions/:periodKey/:scoreUserId", async (c) => {
  const userId = c.get("userId");
  const gameId = uuidSchema.safeParse(c.req.param("id"));
  if (!gameId.success) return err(c, "NOT_FOUND", "game not found");
  const scoreUserId = uuidSchema.safeParse(c.req.param("scoreUserId"));
  if (!scoreUserId.success) return err(c, "NOT_FOUND", "score not found");
  const periodKey = periodKeySchema.safeParse(c.req.param("periodKey"));
  if (!periodKey.success) return err(c, "VALIDATION", "invalid period");

  const score = await visibleScore(userId, gameId.data, periodKey.data, scoreUserId.data);
  const ownerId = score?.ownerId ?? scoreUserId.data;
  const db = getDb();
  await db
    .delete(gameScoreReactions)
    .where(
      and(
        eq(gameScoreReactions.gameId, gameId.data),
        eq(gameScoreReactions.periodKey, periodKey.data),
        eq(gameScoreReactions.scoreUserId, ownerId),
        eq(gameScoreReactions.reactorUserId, userId),
      ),
    );

  const reactions = await reactionsForOneScore(userId, gameId.data, ownerId, periodKey.data);
  const response: SetScoreReactionResponse = { reactions };
  return ok(c, response);
});

/**
 * PUT /v1/games/:id/score-spec — the self-serve "teach us your game" flow.
 * The client tokenizes the user's share, the user taps their score, the
 * client synthesizes a ScoreSpec (`@workshop/shared/scoreParsing`) and sends
 * it here with the example it learned from — optionally alongside a
 * SummarySpec (`@workshop/shared/summarySpec`), the taught recap formatter
 * built from the lines the user kept in the recap preview. Two gates before
 * anything is stored:
 *
 * 1. Registry games are read-only — their specs live in code, so a user
 *    can't (accidentally or otherwise) re-teach Wordle.
 * 2. Re-teaching is admin-only. The FIRST teach of a game (no `score_spec`
 *    yet) is open to any member — that's the tap-the-score flow the client
 *    surfaces on a game's first paste. Once a spec exists, only an admin may
 *    overwrite it, so a stranger can't silently repoison a shared rule a
 *    teammate already fixed.
 * 3. The spec must reproduce `expectedValue` on `exampleRaw`. A spec that
 *    can't parse its own teaching example is rejected outright.
 *
 * Specs live on the shared catalog row, so the first person to teach a game
 * fixes it for everyone, and an admin re-teach fixes a bad spec (the same
 * validation applies; `score_raw` history makes it one rescore away from
 * fixed). The caller's own score for the example is re-posted by the client
 * via the normal upsert, so no rescore happens here.
 *
 * Because this is the one write surface where any signed-in user mutates a
 * GLOBAL row, every successful teach is audited (an append-only
 * `game_spec_revisions` row, written in the same transaction — who, when,
 * what spec, from which example) and pinged to #workshop-admin
 * (`notifyScoreSpecTaught`), so a poisoned config is attributable and
 * visible immediately. Revert = copy the prior revision's values back onto
 * `games`, then `scripts/rescore-game.ts`.
 */
gameRoutes.put(
  "/:id/score-spec",
  rateLimit({
    family: "v1.games.score-spec",
    limit: 20,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const gameId = uuidSchema.safeParse(c.req.param("id"));
    if (!gameId.success) return err(c, "NOT_FOUND", "game not found");

    const parsed = await parseJsonBody(c, setScoreSpecSchema);
    if (!parsed.ok) return parsed.response;

    const db = getDb();
    const [game] = await db.select().from(games).where(eq(games.id, gameId.data)).limit(1);
    if (!game) return err(c, "NOT_FOUND", "game not found");
    if (catalogEntryForKey(game.gameKey)) {
      return err(c, "VALIDATION", "this game's scoring is built in and can't be changed");
    }

    const userId = c.get("userId");
    // Re-teaching a game that ALREADY has a learned spec is admin-only; the
    // first teach (no spec yet) stays open to any member — that's the
    // tap-the-score flow surfaced on a game's first paste. Registry games are
    // read-only for everyone (handled just above). A non-admin who pasted a
    // bad first spec can't silently re-teach over it; an admin fixes it.
    // "Already taught" includes a game whose code came from somewhere other
    // than this endpoint (an operator's `admin:game-code`): it has parse code
    // and no spec, and a first-teach here would silently replace that code.
    if (game.scoreSpec !== null || game.parseCode !== null) {
      const [actor] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!actor || !isAdminUser(actor)) {
        return err(c, "FORBIDDEN", "re-teaching a game's scoring is limited to admins");
      }
    }

    const reproduced = parseScoreWithSpec(parsed.data.spec, parsed.data.exampleRaw);
    if (reproduced !== parsed.data.expectedValue) {
      return err(c, "VALIDATION", "spec does not reproduce the expected score on the example");
    }

    // Same gate for the recap formatter: one that renders its own teaching
    // example to nothing would blank every recap row, so it's never stored.
    const summarySpec = parsed.data.summarySpec ?? null;
    if (summarySpec && evaluateSummarySpec(summarySpec, parsed.data.exampleRaw) === null) {
      return err(c, "VALIDATION", "summary spec produces nothing on the example");
    }

    // The taught spec is also the game's stored code (the spec as data plus a
    // fixed interpreter — lib/gameCode/specCode.ts), so a game taught here is
    // parsed by the sandbox like any other. Written and versioned in the same
    // transaction as the spec it came from.
    const parseCode = compileScoreSpec(parsed.data.spec);
    const formatCode = summarySpec ? compileSummarySpec(summarySpec) : null;
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(games)
        .set({
          scoreSpec: parsed.data.spec,
          scoreDirection: parsed.data.scoreDirection,
          summarySpec,
          parseCode,
          formatCode,
          codeVersion: sql`${games.codeVersion} + 1`,
        })
        .where(eq(games.id, game.id))
        .returning();
      if (!row) return undefined;
      await tx.insert(gameSpecRevisions).values({
        gameId: game.id,
        taughtBy: userId,
        scoreSpec: parsed.data.spec,
        scoreDirection: parsed.data.scoreDirection,
        summarySpec,
        exampleRaw: parsed.data.exampleRaw,
      });
      await tx.insert(gameCodeRevisions).values({
        gameId: game.id,
        version: row.codeVersion,
        parseCode,
        formatCode,
        source: "spec",
        authoredBy: userId,
        note: "Taught through the tap-the-score flow.",
        examples: [{ raw: parsed.data.exampleRaw, expected: parsed.data.expectedValue }],
      });
      return row;
    });
    if (!updated) return err(c, "INTERNAL", "score spec update returned no row");

    await notifyScoreSpecTaught(userId, game.title, {
      replacedExisting: game.scoreSpec !== null || game.parseCode !== null,
      scoreDirection: parsed.data.scoreDirection,
      hasSummarySpec: summarySpec !== null,
    });

    const response: SetGameScoreSpecResponse = { game: toGameShape(updated) };
    return ok(c, response);
  },
);

// Teach v2: previews, picks, parser teaching, direction (see gameTeach.ts).
registerGameTeachRoutes(gameRoutes);

/**
 * GET /v1/games/:id — one game whether or not it is in My Games (pokes v2's
 * game detail for a game you do not have): the game, `inLibrary`, and the
 * viewer's friends who have it (blocks excluded). Not gated by the viewer: a
 * challenge link must open for anyone. Registered last so every literal
 * one-segment GET (`/discovery`, `/catalog`, `/recognizers`) wins first.
 */
gameRoutes.get("/:id", async (c) => {
  const userId = c.get("userId");
  const gameId = uuidSchema.safeParse(c.req.param("id"));
  if (!gameId.success) return err(c, "NOT_FOUND", "game not found");

  const db = getDb();
  const [row] = await db
    .select({ game: gameShapeColumns })
    .from(games)
    .where(eq(games.id, gameId.data))
    .limit(1);
  if (!row) return err(c, "NOT_FOUND", "game not found");

  const [friendIds, blocked] = await Promise.all([friendsOf(userId), blockedIdsFor(userId)]);
  const visibleFriends = friendIds.filter((id) => !blocked.has(id));
  const holders = await db
    .select({
      userId: userGames.userId,
      displayName: users.displayName,
      avatarVersion: avatarVersionSql,
    })
    .from(userGames)
    .innerJoin(users, eq(users.id, userGames.userId))
    .where(
      and(
        eq(userGames.gameId, row.game.id),
        inArray(userGames.userId, [userId, ...visibleFriends]),
      ),
    )
    .orderBy(sql`lower(${users.displayName}) ASC NULLS LAST`, asc(users.id));

  const response: GameDetailResponse = {
    game: toGameShape(row.game),
    inLibrary: holders.some((h) => h.userId === userId),
    friendsWithGame: holders
      .filter((h) => h.userId !== userId)
      .map((h) => ({ id: h.userId, displayName: h.displayName, avatarVersion: h.avatarVersion })),
  };
  return ok(c, response);
});
