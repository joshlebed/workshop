// Challenge links (`/c/:token`, pokes v2) — see `lib/challengeLinks.ts` for the
// model and docs/highscore-pokes-v2.md → "Challenge links" for the product.
//
//   POST /v1/games/:id/challenge-link   mint/reuse mine for (game, day).
//        `challengeLinkMintRoutes`, mounted on `/v1/games` AFTER `gameRoutes`,
//        so it runs behind that router's flag gate, sunset and `requireAuth`.
//   GET  /v1/challenge-links/:token       optional-auth resolve (OG card + landing)
//   GET  /v1/challenge-links/:token/card.png  the preview picture, drawn here
//        (`lib/challengeCard.ts`) and proxied by the Pages `/og/c/:token.png`
//   POST /v1/challenge-links/:token/join  the landing's Add button
//
// `/v1/challenge-links` is its own mount (like `/v1/game-share`) so the resolve
// can serve link crawlers without a session. Minting is gated on
// `pokesV2Enabled(caller)`; resolving and joining are not gated by the viewer
// (a link an admin mints must work for whoever opens it).
//
// Funnel log lines (`msg` is the event): `challenge link minted`,
// `challenge link resolved` (`src`: card | landing | other; `viewer`:
// anonymous | self | friend | stranger), `challenge link joined`
// (`outcome`: instant | already_friends | request | accepted_request).

import {
  type ChallengeLinkPreview,
  type ChallengeLinkResponse,
  type ChallengeLinkScore,
  type ChallengeLinkViewer,
  isChallengeDayCurrent,
  type JoinChallengeLinkResponse,
} from "@workshop/shared/challengeLinks";
import { formatScoreValue } from "@workshop/shared/games";
import { and, eq, or } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { withDbRetry } from "../../db/retry.js";
import {
  challengeLinkJoins,
  challengeLinks,
  gameScores,
  games,
  userGames,
  users,
} from "../../db/schema.js";
import { blockedEitherWay } from "../../lib/blocks.js";
import { cardInitial, drawablePicture, renderChallengeCard } from "../../lib/challengeCard.js";
import {
  type ChallengeLinkRow,
  challengeCardImageUrl,
  challengeCardVersion,
  challengeLinkUrl,
  findOrCreateChallengeLink,
  instantUses,
  isInstant,
  resolveChallengeLink,
} from "../../lib/challengeLinks.js";
import { callerIpKey } from "../../lib/clientIp.js";
import { getConfig } from "../../lib/config.js";
import { toIsoString } from "../../lib/dates.js";
import { previouslyJoinedInvite } from "../../lib/friendInvites.js";
import { sendLinkJoinedPush } from "../../lib/friendRequestPush.js";
import {
  deletePendingBetween,
  hasPendingRequest,
  sendDirectedRequest,
} from "../../lib/friendRequests.js";
import { friendshipEdge, insertFriendshipEdge } from "../../lib/friends.js";
import { readGameIcon } from "../../lib/gameIcons.js";
import { gameScoreUnit, gameShapeColumns, toGameShape } from "../../lib/gameShapes.js";
import { avatarVersionSql, readImage } from "../../lib/images.js";
import { logger } from "../../lib/logger.js";
import { recordFriendMilestones } from "../../lib/milestones.js";
import { isNudgeablePeriod } from "../../lib/nudges.js";
import {
  notifyChallengeLinkMinted,
  notifyChallengeLinkOpened,
} from "../../lib/opsNotifications.js";
import { pokesV2Enabled } from "../../lib/pokesV2.js";
import { parseJsonBody } from "../../lib/request.js";
import { requestOriginColumns } from "../../lib/requestContext.js";
import { err, ok } from "../../lib/response.js";
import { periodKeySchema } from "../../lib/scoreSchemas.js";
import { optionalAuth, requireAuth } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rate-limit.js";
import { workshopGamesSunset } from "../../middleware/workshop-games-sunset.js";

const uuidSchema = z.string().uuid();
const mintSchema = z.object({ periodKey: periodKeySchema });

// --- POST /v1/games/:id/challenge-link — mint/reuse mine for (game, day) ---

export const challengeLinkMintRoutes = new Hono();

challengeLinkMintRoutes.post(
  "/:id/challenge-link",
  rateLimit({
    family: "v1.challengeLinks.mint",
    limit: 60,
    windowSec: 3600,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId: string = c.get("userId");
    const gameId = uuidSchema.safeParse(c.req.param("id"));
    if (!gameId.success) return err(c, "NOT_FOUND", "game not found");
    const parsed = await parseJsonBody(c, mintSchema);
    if (!parsed.ok) return parsed.response;
    const { periodKey } = parsed.data;

    const db = getDb();
    const [caller] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    // Same answer as an absent route: v2 is admin-only until the switch.
    if (!caller || !pokesV2Enabled(caller)) return err(c, "NOT_FOUND", "not found");

    // A link is for a day someone can still play: today, in any timezone
    // (period keys are the client's local date).
    if (!isNudgeablePeriod(periodKey)) {
      return err(c, "VALIDATION", "you can only challenge today's game");
    }
    const [[game], [challenger]] = await Promise.all([
      db.select(gameShapeColumns).from(games).where(eq(games.id, gameId.data)).limit(1),
      db
        .select({ id: users.id, displayName: users.displayName, avatarVersion: avatarVersionSql })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1),
    ]);
    if (!game || !challenger) return err(c, "NOT_FOUND", "game not found");

    const { link, created } = await findOrCreateChallengeLink(userId, game.id, periodKey);
    const card = await cardState(link, game, challenger);
    logger.info("challenge link minted", {
      linkId: link.id,
      challengerId: userId,
      gameId: game.id,
      periodKey,
      reused: !created,
    });
    if (created) await notifyChallengeLinkMinted(userId, game.title);
    const response: ChallengeLinkResponse = {
      token: link.token,
      url: challengeLinkUrl(link.token),
      cardImageUrl: challengeCardImageUrl(link.token, card.cardVersion),
    };
    return ok(c, response, created ? 201 : 200);
  },
);

// --- /v1/challenge-links ---

export const challengeLinkRoutes = new Hono();

// Same flag gate as the rest of the Games surface (404 when off).
challengeLinkRoutes.use("*", async (c, next) => {
  const config = getConfig();
  if (!config.isLocal && !config.gamesEnabled) return err(c, "NOT_FOUND", "not found");
  await next();
});
challengeLinkRoutes.use("*", workshopGamesSunset());

/** Which surface asked: the Pages OG function, the in-app landing, or other. */
function resolveSource(c: Context): "card" | "landing" | "other" {
  const src = c.req.query("src");
  return src === "card" || src === "landing" ? src : "other";
}

/** The challenger's score for the link's day, read live; null once the day is over (server rule). */
async function liveChallengerScore(
  link: ChallengeLinkRow,
  unit: ReturnType<typeof gameScoreUnit>,
): Promise<{ played: boolean; score: ChallengeLinkScore | null }> {
  if (!isNudgeablePeriod(link.periodKey)) return { played: false, score: null };
  const [row] = await getDb()
    .select({ value: gameScores.scoreValue })
    .from(gameScores)
    .where(
      and(
        eq(gameScores.gameId, link.gameId),
        eq(gameScores.userId, link.challengerId),
        eq(gameScores.periodKey, link.periodKey),
      ),
    )
    .limit(1);
  if (!row) return { played: false, score: null };
  const value = row.value === null ? null : Number(row.value);
  if (value === null || !Number.isFinite(value)) return { played: true, score: null };
  return { played: true, score: { value, display: formatScoreValue(value, unit) } };
}

type GameShapeRow = Parameters<typeof toGameShape>[0];
type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * Someone who already used this link, or ever joined at once through any of
 * this challenger's links (and was removed since), can't re-add themselves:
 * Add is an ordinary friend request for them, and the resolve says so
 * (`instant: false`) so the landing's button reads "Send friend request".
 */
async function usedUpInstantJoin(
  userId: string,
  link: ChallengeLinkRow,
  db: Tx | ReturnType<typeof getDb> = getDb(),
): Promise<boolean> {
  if (await previouslyJoinedInvite(link.challengerId, userId, db)) return true;
  const [prior] = await db
    .select({ linkId: challengeLinkJoins.linkId })
    .from(challengeLinkJoins)
    .innerJoin(challengeLinks, eq(challengeLinks.id, challengeLinkJoins.linkId))
    .where(
      and(
        eq(challengeLinkJoins.userId, userId),
        eq(challengeLinks.challengerId, link.challengerId),
        or(eq(challengeLinkJoins.linkId, link.id), eq(challengeLinkJoins.friendshipCreated, true)),
      ),
    )
    .limit(1);
  return !!prior;
}

/**
 * What the preview card shows, by the server's rule (UTC today ±1; a crawler
 * has no date of its own), and its version for `og:image`'s `?v=`.
 */
async function cardState(
  link: ChallengeLinkRow,
  game: GameShapeRow,
  challenger: { displayName: string | null; avatarVersion: string | null },
) {
  const current = isNudgeablePeriod(link.periodKey);
  const { played, score } = await liveChallengerScore(link, gameScoreUnit(game));
  const cardVersion = challengeCardVersion({
    periodKey: link.periodKey,
    current,
    played,
    scoreDisplay: score?.display ?? null,
    challengerName: challenger.displayName,
    avatarVersion: challenger.avatarVersion,
    gameTitle: game.title,
  });
  return { current, played, score, cardVersion };
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `?today=<YYYY-MM-DD>`, the viewer's local date: used only when it is a real
 * date inside the same UTC today ±1 window every period key must be in (a
 * wrong device clock falls back to the server rule). Null otherwise.
 */
function viewerToday(raw: string | undefined): string | null {
  if (!raw || !DATE_KEY.test(raw)) return null;
  const parsed = new Date(`${raw}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) return null;
  return isNudgeablePeriod(raw) ? raw : null;
}

// --- GET /v1/challenge-links/:token — resolve ---
// Public part: challenger, game, day, the live score while the day is current,
// and whether Add is instant right now. `?today=` (the viewer's local date)
// makes "current" mean "the viewer's today" (`isChallengeDayCurrent`); without
// it (the preview card, older clients) it is the server's UTC today ±1. A signed-in viewer also gets `viewer`;
// a block in either direction reads as "no such link". Unauthenticated DB
// entry, so the opening query wraps in withDbRetry.

challengeLinkRoutes.get(
  "/:token",
  optionalAuth,
  rateLimit({ family: "v1.challengeLinks.resolve", limit: 60, windowSec: 60, key: callerIpKey }),
  async (c) => {
    const token = c.req.param("token");
    const link = await withDbRetry(() => resolveChallengeLink(token));
    if (!link) return err(c, "NOT_FOUND", "link not found");

    const db = getDb();
    const [[game], [challenger], uses] = await Promise.all([
      db.select(gameShapeColumns).from(games).where(eq(games.id, link.gameId)).limit(1),
      db
        .select({ id: users.id, displayName: users.displayName, avatarVersion: avatarVersionSql })
        .from(users)
        .where(eq(users.id, link.challengerId))
        .limit(1),
      instantUses(link.id),
    ]);
    if (!game || !challenger) return err(c, "NOT_FOUND", "link not found");

    const viewerId: string | undefined = c.get("userId");
    let viewer: ChallengeLinkViewer | undefined;
    let viewerUsedUp = false;
    if (viewerId) {
      if (await blockedEitherWay(viewerId, challenger.id)) {
        return err(c, "NOT_FOUND", "link not found");
      }
      const isSelf = viewerId === challenger.id;
      const [edge, [owned], requestPending] = await Promise.all([
        isSelf ? Promise.resolve(undefined) : friendshipEdge(viewerId, challenger.id),
        db
          .select({ gameId: userGames.gameId })
          .from(userGames)
          .where(and(eq(userGames.userId, viewerId), eq(userGames.gameId, game.id)))
          .limit(1),
        isSelf ? Promise.resolve(false) : hasPendingRequest(viewerId, challenger.id),
      ]);
      viewer = { isSelf, isFriend: !!edge, hasGame: !!owned, requestPending };
      if (!isSelf && !edge && (await usedUpInstantJoin(viewerId, link))) viewerUsedUp = true;
    }

    const card = await cardState(link, game, challenger);
    const today = viewerToday(c.req.query("today"));
    const current = today ? isChallengeDayCurrent(link.periodKey, today) : card.current;
    logger.info("challenge link resolved", {
      linkId: link.id,
      src: resolveSource(c),
      viewer: !viewer
        ? "anonymous"
        : viewer.isSelf
          ? "self"
          : viewer.isFriend
            ? "friend"
            : "stranger",
      viewerId: viewerId ?? null,
    });
    // The preview card's own fetch (`src=card`) is a crawler, and the
    // challenger opening their own link is not news.
    if (resolveSource(c) === "landing" && !viewer?.isSelf) {
      await notifyChallengeLinkOpened(
        challenger.id,
        game.title,
        viewer && viewerId
          ? { userId: viewerId, relation: viewer.isFriend ? "friend" : "stranger" }
          : null,
      );
    }

    const response: ChallengeLinkPreview = {
      token: link.token,
      challenger: {
        userId: challenger.id,
        displayName: challenger.displayName,
        avatarVersion: challenger.avatarVersion,
      },
      game: toGameShape(game),
      periodKey: link.periodKey,
      current,
      score: current ? card.score : null,
      challengerPlayed: current ? card.played : false,
      instant: !viewerUsedUp && isInstant(link.createdAt, uses),
      ...(viewer ? { viewer } : {}),
      cardVersion: card.cardVersion,
    };
    return ok(c, response);
  },
);

// --- GET /v1/challenge-links/:token/card.png — the preview picture ---
// The challenger's photo beside the game's icon, as a 1200×630 PNG. Public
// (link crawlers fetch it through highscore.live's `/og/c/:token.png`, which
// adds the edge caching). `X-Card-Version` is the link's current
// `cardVersion`: the Pages function holds the picture for a day only when the
// `?v=` it was asked for matches it. Drawn here and not in the Pages function
// because a Worker on the free plan gets 10ms of CPU and this costs ~1s there
// (`lib/challengeCard.ts` has the story).

challengeLinkRoutes.get(
  "/:token/card.png",
  rateLimit({ family: "v1.challengeLinks.card", limit: 60, windowSec: 60, key: callerIpKey }),
  async (c) => {
    const started = Date.now();
    const link = await withDbRetry(() => resolveChallengeLink(c.req.param("token")));
    if (!link) return err(c, "NOT_FOUND", "link not found");

    const db = getDb();
    const [[game], [challenger]] = await Promise.all([
      db.select(gameShapeColumns).from(games).where(eq(games.id, link.gameId)).limit(1),
      db
        .select({
          displayName: users.displayName,
          avatarKey: users.avatarKey,
          avatarVersion: avatarVersionSql,
        })
        .from(users)
        .where(eq(users.id, link.challengerId))
        .limit(1),
    ]);
    if (!game || !challenger) return err(c, "NOT_FOUND", "link not found");

    const [card, avatar, gameIcon] = await Promise.all([
      cardState(link, game, challenger),
      challenger.avatarKey ? readImage(challenger.avatarKey) : Promise.resolve(null),
      readGameIcon(game.id).catch((error: unknown) => {
        logger.warn("challenge card game icon failed", { error, gameId: game.id });
        return null;
      }),
    ]);
    const png = await renderChallengeCard({
      avatar: drawablePicture(avatar),
      initial: cardInitial(challenger.displayName),
      gameIcon: drawablePicture(gameIcon),
    });
    if (!png) return err(c, "INTERNAL", "card unavailable", undefined, 503);
    logger.info("challenge card drawn", {
      linkId: link.id,
      bytes: png.byteLength,
      ms: Date.now() - started,
    });
    return c.body(new Uint8Array(png), 200, {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=300",
      "X-Card-Version": card.cardVersion,
    });
  },
);

// --- POST /v1/challenge-links/:token/join — Add ---
// Inside the limits: the friendship forms now (`source = 'challenge_link'`,
// `requested_by` = the joiner), pending requests between the pair are cleared,
// the use is recorded, and the challenger gets a push. Outside them (or for
// someone who already used this link once and was removed since): exactly an
// ordinary friend request. Never adds the game. Already friends: `accepted`,
// nothing written.

challengeLinkRoutes.post(
  "/:token/join",
  requireAuth,
  rateLimit({
    family: "v1.challengeLinks.join",
    limit: 30,
    windowSec: 3600,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId: string = c.get("userId");
    const link = await resolveChallengeLink(c.req.param("token"));
    if (!link) return err(c, "NOT_FOUND", "link not found");
    const challengerId = link.challengerId;
    if (challengerId === userId) return err(c, "VALIDATION", "this is your own challenge link");
    if (await blockedEitherWay(userId, challengerId)) {
      return err(c, "NOT_FOUND", "link not found");
    }

    const db = getDb();
    const [challenger] = await db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(eq(users.id, challengerId))
      .limit(1);
    if (!challenger) return err(c, "NOT_FOUND", "link not found");
    const friendShape = (since: Date) => ({
      userId: challenger.id,
      displayName: challenger.displayName,
      friendsSince: toIsoString(since),
    });
    const logJoin = (outcome: string) =>
      logger.info("challenge link joined", {
        linkId: link.id,
        challengerId,
        joinerId: userId,
        gameId: link.gameId,
        outcome,
      });

    const existing = await friendshipEdge(userId, challengerId);
    if (existing) {
      logJoin("already_friends");
      const response: JoinChallengeLinkResponse = {
        status: "accepted",
        friend: friendShape(existing.createdAt),
        instant: false,
      };
      return ok(c, response);
    }

    // The link row lock serializes joins on one link, so two people racing
    // for the last use can't both get in: the second sees the first's row.
    const formed = await db.transaction(async (tx) => {
      await tx
        .select({ id: challengeLinks.id })
        .from(challengeLinks)
        .where(eq(challengeLinks.id, link.id))
        .for("update");
      if (
        (await usedUpInstantJoin(userId, link, tx)) ||
        !isInstant(link.createdAt, await instantUses(link.id, tx))
      ) {
        return false;
      }
      const created = await insertFriendshipEdge(tx, userId, challengerId, {
        requestedBy: userId,
        source: "challenge_link",
      });
      if (!created) return false;
      await deletePendingBetween(userId, challengerId, tx);
      await tx
        .insert(challengeLinkJoins)
        .values({ linkId: link.id, userId, friendshipCreated: true, ...requestOriginColumns() });
      return true;
    });

    if (formed) {
      await recordFriendMilestones(userId, challengerId, userId);
      const [game] = await db
        .select({ id: games.id, title: games.title })
        .from(games)
        .where(eq(games.id, link.gameId))
        .limit(1);
      if (game) await sendLinkJoinedPush(userId, challengerId, game);
      logJoin("instant");
      const edge = await friendshipEdge(userId, challengerId);
      const response: JoinChallengeLinkResponse = {
        status: "accepted",
        friend: friendShape(edge?.createdAt ?? new Date()),
        instant: true,
      };
      return ok(c, response, 201);
    }

    const result = await sendDirectedRequest(userId, challengerId);
    await db
      .insert(challengeLinkJoins)
      .values({ linkId: link.id, userId, friendshipCreated: false, ...requestOriginColumns() })
      .onConflictDoNothing();
    logJoin(result.status === "accepted" ? "accepted_request" : "request");
    const response: JoinChallengeLinkResponse =
      result.status === "accepted"
        ? { status: "accepted", friend: friendShape(result.friendsSince), instant: false }
        : { status: "pending", friend: null, instant: false };
    return ok(c, response, 201);
  },
);
