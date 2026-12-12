// Friends surface (spec §3.4, G2a) — share-link invites + the symmetric
// friend graph. Friendship is binary: no roles, no capability matrix.
// Others' game scores are gated solely by `friendsOf(viewer)` (see
// `routes/v1/games.ts`).

import { WORKSHOP_CLIENTS, type WorkshopClient } from "@workshop/shared/constants";
import {
  type AcceptFriendRequestResponse,
  type FriendInviteResponse,
  type FriendProfileGame,
  type FriendProfileResponse,
  type FriendRequestPreview,
  type FriendRequestStatus,
  type FriendRequestSummary,
  type FriendRequestsResponse,
  type FriendSummary,
  type FriendshipState,
  type FriendsResponse,
  type FriendUser,
  HEAD_TO_HEAD_RANGES,
  type HeadToHeadResponse,
  type MutualSummary,
  type MutualsResponse,
  type SendFriendRequestResponse,
} from "@workshop/shared/friends";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { withDbRetry } from "../../db/retry.js";
import {
  friendInviteJoins,
  friendRequests,
  friendships,
  gameScores,
  games,
  userGames,
  users,
} from "../../db/schema.js";
import { isAdminUser } from "../../lib/admin.js";
import { blockedEitherWay, blockedIdsFor } from "../../lib/blocks.js";
import { CARD_CACHE_LONG } from "../../lib/cardAssets.js";
import { oldLinksSendRequests, resolveVouchOwner } from "../../lib/challengeLinks.js";
import { callerIpKey } from "../../lib/clientIp.js";
import { getConfig } from "../../lib/config.js";
import { toIsoString } from "../../lib/dates.js";
import { inviteIsInstant } from "../../lib/friendInvites.js";
import {
  deletePendingBetween,
  formFriendshipFromRequest,
  sendDirectedRequest,
} from "../../lib/friendRequests.js";
import {
  addFriendship,
  friendshipEdge,
  friendsOf,
  insertFriendshipEdge,
  removeFriendship,
} from "../../lib/friends.js";
import { scoreCodeFields } from "../../lib/gameCodeService.js";
import { gameShapeColumns, todayPeriodKey, toGameShape } from "../../lib/gameShapes.js";
import { resolveGameShareLink } from "../../lib/gameShareLinks.js";
import { anySharedGame, loadHeadToHead } from "../../lib/headToHead.js";
import { avatarVersionSql } from "../../lib/images.js";
import { recordFriendMilestones } from "../../lib/milestones.js";
import { isUniqueViolation } from "../../lib/pgErrors.js";
import { parseJsonBody } from "../../lib/request.js";
import { requestOriginColumns } from "../../lib/requestContext.js";
import { err, ok } from "../../lib/response.js";
import { periodKeySchema } from "../../lib/scoreSchemas.js";
import { generateShareSlug, isValidShareSlug } from "../../lib/shareSlug.js";
import { friendInviteCardTitle, readTextCard } from "../../lib/textCard.js";
import { optionalAuth, requireAuth } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rate-limit.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeStatus(value: string): FriendRequestStatus {
  return value === "accepted" || value === "declined" ? value : "pending";
}

const sendRequestSchema = z.object({
  userId: z.string().uuid(),
  /**
   * A play-link token (`/g/:token`) the target minted. Until pokes v2 goes
   * public, holding one forms the friendship at once (`play_link`); after
   * the switch (`oldLinksSendRequests`) the request stays pending like any other.
   */
  via: z.string().optional(),
});
const workshopClientHeaderSchema = z.enum(WORKSHOP_CLIENTS).default("workshop");

const FRIEND_INVITE_BASE_URLS = {
  workshop: {
    local: "http://localhost:8083",
    production: "https://workshop-a2v.pages.dev",
  },
  highscore: {
    local: "http://localhost:8082",
    production: "https://highscore.live",
  },
} as const satisfies Record<WorkshopClient, { local: string; production: string }>;

/**
 * Where the invite link lands. G2b owns the client accept route; the web
 * origin mirrors the CORS allowlist in `app.ts`. The validated client header
 * picks the brand; absent headers belong to old Workshop clients.
 */
function friendInviteUrl(
  token: string,
  client: WorkshopClient,
  isLocal = getConfig().isLocal,
): string {
  const bases = FRIEND_INVITE_BASE_URLS[client];
  const base = isLocal ? bases.local : bases.production;
  return `${base}/friends/accept/${token}`;
}

function parseWorkshopClientHeader(value: string | undefined): WorkshopClient | null {
  const parsed = workshopClientHeaderSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const __internal = { friendInviteUrl, parseWorkshopClientHeader };

export const friendRoutes = new Hono();

// Same flag gate as the games surface (spec §3: 404 — not 403 — so the
// surface is indistinguishable from absent when off).
friendRoutes.use("*", async (c, next) => {
  const config = getConfig();
  if (!config.isLocal && !config.gamesEnabled) {
    return err(c, "NOT_FOUND", "not found");
  }
  await next();
});

// --- GET /v1/friends — my friends, newest edge first ---

friendRoutes.get("/", requireAuth, async (c) => {
  const userId = c.get("userId");
  const db = getDb();
  const edges = await db
    .select({
      userLow: friendships.userLow,
      userHigh: friendships.userHigh,
      createdAt: friendships.createdAt,
    })
    .from(friendships)
    .where(or(eq(friendships.userLow, userId), eq(friendships.userHigh, userId)));

  const byFriendId = new Map(
    edges.map((e) => [e.userLow === userId ? e.userHigh : e.userLow, e.createdAt]),
  );
  const friendIds = [...byFriendId.keys()];
  const userRows =
    friendIds.length === 0
      ? []
      : await db
          .select({ id: users.id, displayName: users.displayName, avatarVersion: avatarVersionSql })
          .from(users)
          .where(inArray(users.id, friendIds));

  const friends = userRows
    .map((u) => ({
      userId: u.id,
      displayName: u.displayName,
      avatarVersion: u.avatarVersion,
      friendsSince: toIsoString(byFriendId.get(u.id) ?? new Date(0)),
    }))
    .sort((a, b) => b.friendsSince.localeCompare(a.friendsSince));

  const response: FriendsResponse = { friends };
  return ok(c, response);
});

// --- POST /v1/friends/invite — get my personal share-link invite ---
// The link is **reusable** (anyone who opens it can add me — see the accept
// handler), so a user has exactly one stable personal link: reuse the
// existing row if present, mint one on first request. Re-opening Friends or
// re-sharing therefore returns the same URL instead of accumulating dead rows.

friendRoutes.post(
  "/invite",
  requireAuth,
  rateLimit({
    family: "v1.friends.invite",
    limit: 30,
    windowSec: 3600,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const client = parseWorkshopClientHeader(c.req.header("X-Workshop-Client"));
    if (!client) return err(c, "VALIDATION", "invalid X-Workshop-Client header");

    const userId = c.get("userId");
    const db = getDb();

    // Stable link: reuse the oldest existing one for this inviter. Directed
    // requests share this table (`invitee_id` set, no token) — skip them.
    const [existing] = await db
      .select({ token: friendRequests.token })
      .from(friendRequests)
      .where(and(eq(friendRequests.inviterId, userId), isNull(friendRequests.inviteeId)))
      .orderBy(asc(friendRequests.createdAt))
      .limit(1);
    if (existing?.token) {
      const response: FriendInviteResponse = {
        token: existing.token,
        url: friendInviteUrl(existing.token, client),
      };
      return ok(c, response, 201);
    }

    // First link for this user — mint one. Slug collisions are rare but
    // real at scale, so retry a few times.
    for (let attempt = 0; attempt < 3; attempt++) {
      const token = generateShareSlug();
      const [inserted] = await db
        .insert(friendRequests)
        .values({ inviterId: userId, token })
        .onConflictDoNothing({ target: friendRequests.token })
        .returning({ token: friendRequests.token });
      if (inserted?.token) {
        const response: FriendInviteResponse = {
          token: inserted.token,
          url: friendInviteUrl(inserted.token, client),
        };
        return ok(c, response, 201);
      }
    }
    return err(c, "INTERNAL", "could not allocate an invite token");
  },
);

// --- POST /v1/friends/invite/reset — rotate my personal invite link ---
// Mints a fresh slug on my one stable invite row, invalidating the old link:
// anyone holding the previous URL now 404s on preview + accept. Same reusable-
// link model as /invite (one row per inviter) — this just rotates the slug, the
// way `POST /v1/lists/:id/share/reset` rotates a list's share slug. If I've
// never generated a link, this mints my first one, so reset doubles as a safe
// first-time create. Retries on the rare slug collision.

friendRoutes.post(
  "/invite/reset",
  requireAuth,
  rateLimit({
    family: "v1.friends.invite",
    limit: 30,
    windowSec: 3600,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const client = parseWorkshopClientHeader(c.req.header("X-Workshop-Client"));
    if (!client) return err(c, "VALIDATION", "invalid X-Workshop-Client header");

    const userId = c.get("userId");
    const db = getDb();

    // Rotate the canonical (oldest) LINK row only — legacy single-use data
    // could leave a user with several rows, and updating them all to one slug
    // would self-collide. The oldest `invitee_id IS NULL` row is the one
    // `/invite` hands out; directed-request rows (invitee set, token NULL)
    // must never receive a token or they'd become accept-able share links.
    const [existing] = await db
      .select({ id: friendRequests.id })
      .from(friendRequests)
      .where(and(eq(friendRequests.inviterId, userId), isNull(friendRequests.inviteeId)))
      .orderBy(asc(friendRequests.createdAt))
      .limit(1);

    for (let attempt = 0; attempt < 5; attempt++) {
      const token = generateShareSlug();
      try {
        if (existing) {
          const [updated] = await db
            .update(friendRequests)
            .set({ token, inviteIssuedAt: new Date() })
            .where(eq(friendRequests.id, existing.id))
            .returning({ token: friendRequests.token });
          if (updated?.token) {
            const response: FriendInviteResponse = {
              token: updated.token,
              url: friendInviteUrl(updated.token, client),
            };
            return ok(c, response);
          }
        } else {
          const [inserted] = await db
            .insert(friendRequests)
            .values({ inviterId: userId, token })
            .onConflictDoNothing({ target: friendRequests.token })
            .returning({ token: friendRequests.token });
          if (inserted?.token) {
            const response: FriendInviteResponse = {
              token: inserted.token,
              url: friendInviteUrl(inserted.token, client),
            };
            return ok(c, response, 201);
          }
        }
      } catch (e) {
        if (isUniqueViolation(e, "friend_requests_token_unique")) continue;
        throw e;
      }
    }
    return err(c, "INTERNAL", "could not allocate an invite token");
  },
);

// --- GET /v1/friends/requests/:token — public inviter preview ---
// No auth required: the recipient sees who's inviting them before signing in
// (same shape as the public list-share preview). A valid bearer token adds the
// viewer-relative `viewerIsFriend` so the client can skip the accept card for
// an existing friend. Unauthenticated DB endpoint, so the opening query wraps
// in withDbRetry (Neon cold-start; backend CLAUDE.md).

friendRoutes.get(
  "/requests/:token",
  rateLimit({ family: "v1.friends.preview", limit: 60, windowSec: 60, key: callerIpKey }),
  optionalAuth,
  async (c) => {
    const token = c.req.param("token");
    if (!isValidShareSlug(token)) return err(c, "NOT_FOUND", "invite not found");

    const db = getDb();
    const [row] = await withDbRetry(() =>
      db
        .select({
          status: friendRequests.status,
          createdAt: friendRequests.createdAt,
          inviteIssuedAt: friendRequests.inviteIssuedAt,
          inviterId: users.id,
          inviterName: users.displayName,
        })
        .from(friendRequests)
        .innerJoin(users, eq(users.id, friendRequests.inviterId))
        .where(and(eq(friendRequests.token, token), isNull(friendRequests.inviteeId)))
        .limit(1),
    );
    if (!row) return err(c, "NOT_FOUND", "invite not found");

    const viewerId = c.get("userId") as string | undefined;
    if (viewerId && (await blockedEitherWay(viewerId, row.inviterId))) {
      return err(c, "NOT_FOUND", "invite not found");
    }
    const viewerIsFriend =
      !!viewerId && viewerId !== row.inviterId && !!(await friendshipEdge(viewerId, row.inviterId));

    const response: FriendRequestPreview = {
      inviter: { userId: row.inviterId, displayName: row.inviterName },
      status: normalizeStatus(row.status),
      viewerIsFriend,
      instant: !oldLinksSendRequests() || (await inviteIsInstant({ ...row, token }, viewerId)),
    };
    return ok(c, response);
  },
);

// --- GET /v1/friends/requests/:token/card — the invite's preview picture ---
// The PNG a shared friend invite shows ("Josh wants to be friends",
// `lib/textCard.ts`): drawn on the first request for those words and read from
// image storage after that. HighScore's Pages Function `/og/friend/<token>.png`
// passes it through and the edge keeps it.

friendRoutes.get(
  "/requests/:token/card",
  rateLimit({ family: "v1.friends.card", limit: 120, windowSec: 60, key: callerIpKey }),
  async (c) => {
    const token = c.req.param("token");
    if (!isValidShareSlug(token)) return err(c, "NOT_FOUND", "invite not found");

    const [row] = await withDbRetry(() =>
      getDb()
        .select({ inviterName: users.displayName })
        .from(friendRequests)
        .innerJoin(users, eq(users.id, friendRequests.inviterId))
        .where(and(eq(friendRequests.token, token), isNull(friendRequests.inviteeId)))
        .limit(1),
    );
    if (!row) return err(c, "NOT_FOUND", "invite not found");

    const png = await readTextCard(friendInviteCardTitle(row.inviterName));
    if (!png) return err(c, "INTERNAL", "card unavailable");
    return new Response(png, {
      headers: { "Cache-Control": CARD_CACHE_LONG, "Content-Type": "image/png" },
    });
  },
);

// --- POST /v1/friends/requests/:token/accept ---

friendRoutes.post(
  "/requests/:token/accept",
  requireAuth,
  rateLimit({
    family: "v1.friends.accept",
    limit: 30,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const token = c.req.param("token");
    if (!isValidShareSlug(token)) return err(c, "NOT_FOUND", "invite not found");

    const db = getDb();
    const [request] = await db
      .select({ id: friendRequests.id, inviterId: friendRequests.inviterId })
      .from(friendRequests)
      .where(and(eq(friendRequests.token, token), isNull(friendRequests.inviteeId)))
      .limit(1);
    if (!request) return err(c, "NOT_FOUND", "invite not found");
    if (request.inviterId === userId) {
      return err(c, "VALIDATION", "you can't accept your own invite");
    }
    if (await blockedEitherWay(userId, request.inviterId)) {
      return err(c, "NOT_FOUND", "invite not found");
    }

    const [inviter] = await db
      .select({ id: users.id, displayName: users.displayName, avatarVersion: avatarVersionSql })
      .from(users)
      .where(eq(users.id, request.inviterId))
      .limit(1);
    if (!inviter) return err(c, "INTERNAL", "inviter lookup failed");

    // Same limits as challenge links. Lock and re-read the token so a reset
    // or two recipients racing for the last use cannot bypass the limits.
    if (oldLinksSendRequests()) {
      const formed = await db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(friendRequests)
          .where(and(eq(friendRequests.id, request.id), eq(friendRequests.token, token)))
          .for("update");
        if (!locked?.token) return "missing" as const;
        if (await friendshipEdge(userId, inviter.id, tx)) return "existing" as const;
        if (!(await inviteIsInstant({ ...locked, token: locked.token }, userId, tx)))
          return "request" as const;
        const created = await insertFriendshipEdge(tx, userId, inviter.id, {
          requestedBy: userId,
          source: "invite_link",
        });
        if (!created) return "existing" as const;
        await deletePendingBetween(userId, inviter.id, tx);
        await tx.insert(friendInviteJoins).values({
          token,
          inviterId: inviter.id,
          userId,
          friendshipCreated: true,
          ...requestOriginColumns(),
        });
        return "created" as const;
      });
      if (formed === "missing") return err(c, "NOT_FOUND", "invite not found");
      if (formed === "created") await recordFriendMilestones(userId, inviter.id, userId);
      if (formed === "created" || formed === "existing") {
        const edge = await friendshipEdge(userId, inviter.id);
        if (!edge) return err(c, "INTERNAL", "friendship lookup failed");
        const response: AcceptFriendRequestResponse = {
          friend: {
            userId: inviter.id,
            displayName: inviter.displayName,
            avatarVersion: inviter.avatarVersion,
            friendsSince: toIsoString(edge.createdAt),
          },
          status: "accepted",
        };
        return ok(c, response);
      }
      const result = await sendDirectedRequest(userId, inviter.id);
      await db
        .insert(friendInviteJoins)
        .values({
          token,
          inviterId: inviter.id,
          userId,
          friendshipCreated: false,
          ...requestOriginColumns(),
        })
        .onConflictDoNothing();
      // JS shipped before pokes v2 reads any 2xx here as "you are friends now".
      // Only a client that says it understands a pending answer (`?pending=1`,
      // sent by `acceptFriendRequest` from v2 on) gets one; an older client
      // gets a refusal whose message it shows as-is. The request is sent
      // either way.
      if (result.status === "pending" && c.req.query("pending") !== "1") {
        const name = inviter.displayName?.trim() || "they";
        return err(
          c,
          "CONFLICT",
          `Friend request sent. You'll see each other's scores once ${name} accepts.`,
        );
      }
      const since = result.status === "accepted" ? result.friendsSince : result.requestedAt;
      const response: AcceptFriendRequestResponse = {
        friend: {
          userId: inviter.id,
          displayName: inviter.displayName,
          avatarVersion: inviter.avatarVersion,
          friendsSince: toIsoString(since),
        },
        status: result.status,
      };
      return ok(c, response);
    }

    // Reusable link: anyone who opens it can add the inviter, any number of
    // times. The `friendships` edge is the source of truth and the insert is
    // idempotent, so re-accepting (or a second person accepting) is a no-op
    // beyond ensuring the edge exists. This row's legacy `status` /
    // `responded_at` columns are left untouched (see schema comment), but any
    // pending *directed* request between the pair is consumed — the link
    // accept satisfied it.
    await addFriendship(request.inviterId, userId, userId, {
      requestedBy: userId,
      source: "invite_link",
    });
    await deletePendingBetween(request.inviterId, userId);

    const edge = await friendshipEdge(request.inviterId, userId);
    if (!edge) return err(c, "INTERNAL", "inviter lookup failed");

    const response: AcceptFriendRequestResponse = {
      friend: {
        userId: inviter.id,
        displayName: inviter.displayName,
        avatarVersion: inviter.avatarVersion,
        friendsSince: toIsoString(edge.createdAt),
      },
      status: "accepted",
    };
    return ok(c, response);
  },
);

// --- GET /v1/friends/requests — my pending directed requests, both sides ---
// Directed requests (mutuals / profile flow) live in `friend_requests` rows
// with `invitee_id` set; rows exist only while pending. Inbound powers the
// Requests section + the profile-menu badge; outbound powers "Requested"
// states on mutual cards and the profile page.

friendRoutes.get("/requests", requireAuth, async (c) => {
  const userId = c.get("userId");
  const db = getDb();
  const [inboundRows, outboundRows] = await Promise.all([
    db
      .select({
        userId: users.id,
        displayName: users.displayName,
        avatarVersion: avatarVersionSql,
        requestedAt: friendRequests.createdAt,
      })
      .from(friendRequests)
      .innerJoin(users, eq(users.id, friendRequests.inviterId))
      .where(and(eq(friendRequests.inviteeId, userId), eq(friendRequests.status, "pending")))
      .orderBy(desc(friendRequests.createdAt)),
    db
      .select({
        userId: users.id,
        displayName: users.displayName,
        avatarVersion: avatarVersionSql,
        requestedAt: friendRequests.createdAt,
      })
      .from(friendRequests)
      .innerJoin(users, eq(users.id, friendRequests.inviteeId))
      .where(and(eq(friendRequests.inviterId, userId), eq(friendRequests.status, "pending")))
      .orderBy(desc(friendRequests.createdAt)),
  ]);

  const toSummary = (r: (typeof inboundRows)[number]): FriendRequestSummary => ({
    userId: r.userId,
    displayName: r.displayName,
    avatarVersion: r.avatarVersion,
    requestedAt: toIsoString(r.requestedAt),
  });
  const response: FriendRequestsResponse = {
    inbound: inboundRows.map(toSummary),
    outbound: outboundRows.map(toSummary),
  };
  return ok(c, response);
});

// --- POST /v1/friends/requests — send a directed friend request ---
// Idempotent and convergent: already-friends returns `accepted`; a pending
// inbound from the target auto-accepts (both wanted it); a duplicate send
// no-ops on the partial unique index and stays `pending`.

friendRoutes.post(
  "/requests",
  requireAuth,
  rateLimit({
    family: "v1.friends.request",
    limit: 60,
    windowSec: 3600,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const parsed = await parseJsonBody(c, sendRequestSchema);
    if (!parsed.ok) return parsed.response;
    const targetId = parsed.data.userId;
    if (targetId === userId) return err(c, "VALIDATION", "you can't friend yourself");

    const db = getDb();
    const [target] = await db
      .select({ id: users.id, displayName: users.displayName, avatarVersion: avatarVersionSql })
      .from(users)
      .where(eq(users.id, targetId))
      .limit(1);
    if (!target) return err(c, "NOT_FOUND", "user not found");
    // A block in either direction reads as "no such user" (no probing).
    if (await blockedEitherWay(userId, targetId)) return err(c, "NOT_FOUND", "user not found");

    const friendShape = (edgeCreatedAt: Date): FriendSummary => ({
      userId: target.id,
      displayName: target.displayName,
      avatarVersion: target.avatarVersion,
      friendsSince: toIsoString(edgeCreatedAt),
    });

    const existingEdge = await friendshipEdge(userId, targetId);
    if (existingEdge) {
      const response: SendFriendRequestResponse = {
        status: "accepted",
        friend: friendShape(existingEdge.createdAt),
      };
      return ok(c, response);
    }

    // A play link the target minted vouches the sender in: they were handed
    // it by the target (the same trust an invite link carries), so form the
    // edge now rather than parking a pending request the target has to find.
    // Pokes v2 retires this at the switch: from then on it is a request.
    const via = parsed.data.via;
    const vouched =
      !oldLinksSendRequests() &&
      via !== undefined &&
      isValidShareSlug(via) &&
      (await resolveGameShareLink(via))?.userId === targetId;
    if (vouched) {
      await addFriendship(userId, targetId, userId, { requestedBy: userId, source: "play_link" });
      await deletePendingBetween(userId, targetId);
      const edge = await friendshipEdge(userId, targetId);
      if (!edge) return err(c, "INTERNAL", "friendship lookup failed");
      const response: SendFriendRequestResponse = {
        status: "accepted",
        friend: friendShape(edge.createdAt),
      };
      return ok(c, response, 201);
    }

    const result = await sendDirectedRequest(userId, targetId);
    const response: SendFriendRequestResponse =
      result.status === "accepted"
        ? { status: "accepted", friend: friendShape(result.friendsSince) }
        : { status: "pending", friend: null };
    return ok(c, response, 201);
  },
);

// --- POST /v1/friends/requests/user/:userId/accept — accept an inbound request ---
// Addressed by the sender's user id (the UI always knows it), under the
// `/requests/user/` prefix so it can't collide with the share-link token
// accept route above.

friendRoutes.post(
  "/requests/user/:userId/accept",
  requireAuth,
  rateLimit({
    family: "v1.friends.requestAccept",
    limit: 60,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const userId = c.get("userId");
    const senderId = c.req.param("userId");
    if (!UUID_RE.test(senderId)) return err(c, "NOT_FOUND", "request not found");

    const db = getDb();
    const [pending] = await db
      .select({ id: friendRequests.id })
      .from(friendRequests)
      .where(
        and(
          eq(friendRequests.inviterId, senderId),
          eq(friendRequests.inviteeId, userId),
          eq(friendRequests.status, "pending"),
        ),
      )
      .limit(1);
    if (!pending) return err(c, "NOT_FOUND", "request not found");
    if (await blockedEitherWay(userId, senderId)) return err(c, "NOT_FOUND", "request not found");

    const edge = await formFriendshipFromRequest(senderId, userId);
    const [[sender]] = await Promise.all([
      db
        .select({ id: users.id, displayName: users.displayName, avatarVersion: avatarVersionSql })
        .from(users)
        .where(eq(users.id, senderId))
        .limit(1),
    ]);
    if (!edge || !sender) return err(c, "INTERNAL", "sender lookup failed");

    const response: AcceptFriendRequestResponse = {
      friend: {
        userId: sender.id,
        displayName: sender.displayName,
        avatarVersion: sender.avatarVersion,
        friendsSince: toIsoString(edge.createdAt),
      },
    };
    return ok(c, response);
  },
);

// --- DELETE /v1/friends/requests/user/:userId — cancel or deny, silently ---
// One verb for both sides: drops any pending directed request between me and
// `:userId` (at most one direction can be pending — cross-requests
// auto-accept). Deny is invisible to the sender and re-requesting is allowed.

friendRoutes.delete("/requests/user/:userId", requireAuth, async (c) => {
  const userId = c.get("userId");
  const otherId = c.req.param("userId");
  if (!UUID_RE.test(otherId)) return err(c, "NOT_FOUND", "request not found");
  if (otherId === userId) return err(c, "VALIDATION", "you can't request yourself");

  await deletePendingBetween(userId, otherId);
  return ok(c, { ok: true });
});

// --- GET /v1/friends/mutuals — friends of friends, most-connected first ---
// Two-hop walk over `friendships`: candidates are everyone adjacent to one
// of my friends who isn't me and isn't already my friend. Computed in app
// code (two indexed queries) — friend graphs here are small.

friendRoutes.get("/mutuals", requireAuth, async (c) => {
  const userId = c.get("userId");
  const myFriends = await friendsOf(userId);
  if (myFriends.length === 0) {
    const response: MutualsResponse = { mutuals: [] };
    return ok(c, response);
  }

  const friendSet = new Set(myFriends);
  const blocked = await blockedIdsFor(userId);
  const db = getDb();
  const edges = await db
    .select({ userLow: friendships.userLow, userHigh: friendships.userHigh })
    .from(friendships)
    .where(or(inArray(friendships.userLow, myFriends), inArray(friendships.userHigh, myFriends)));

  // candidate id → which of my friends connect to them.
  const connectorsByCandidate = new Map<string, Set<string>>();
  for (const e of edges) {
    for (const [mine, other] of [
      [e.userLow, e.userHigh],
      [e.userHigh, e.userLow],
    ] as const) {
      if (!friendSet.has(mine)) continue;
      if (other === userId || friendSet.has(other) || blocked.has(other)) continue;
      const connectors = connectorsByCandidate.get(other) ?? new Set<string>();
      connectors.add(mine);
      connectorsByCandidate.set(other, connectors);
    }
  }
  if (connectorsByCandidate.size === 0) {
    const response: MutualsResponse = { mutuals: [] };
    return ok(c, response);
  }

  const nameIds = [
    ...new Set([
      ...connectorsByCandidate.keys(),
      ...[...connectorsByCandidate.values()].flatMap((s) => [...s]),
    ]),
  ];
  const nameRows = await db
    .select({ id: users.id, displayName: users.displayName, avatarVersion: avatarVersionSql })
    .from(users)
    .where(inArray(users.id, nameIds));
  const personById = new Map(nameRows.map((u) => [u.id, u]));
  const byName = (a: FriendUser, b: FriendUser) =>
    (a.displayName ?? "").localeCompare(b.displayName ?? "");

  const mutuals: MutualSummary[] = [...connectorsByCandidate.entries()]
    .map(([candidateId, connectors]) => ({
      userId: candidateId,
      displayName: personById.get(candidateId)?.displayName ?? null,
      avatarVersion: personById.get(candidateId)?.avatarVersion ?? null,
      mutualCount: connectors.size,
      mutualFriends: [...connectors]
        .map((id) => ({ userId: id, displayName: personById.get(id)?.displayName ?? null }))
        .sort(byName),
    }))
    .sort((a, b) => b.mutualCount - a.mutualCount || byName(a, b));

  const response: MutualsResponse = { mutuals };
  return ok(c, response);
});

// --- GET /v1/friends/users/:userId — a user's profile, viewer-relative ---
// Games are public: every viewer who can see the profile gets the subject's
// game list. The subject's score for `?period=` (default today UTC) is only
// attached for friends/self — non-friends get `score: null` on every row.
// A viewer with no relationship AND no mutual friends gets 404 —
// indistinguishable from a missing user, so the endpoint can't be used to
// probe arbitrary ids. The real admin is the exception (admin names link here).

async function isRealAdmin(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ? isAdminUser(row) : false;
}

friendRoutes.get("/users/:userId", requireAuth, async (c) => {
  const viewerId = c.get("userId");
  const targetId = c.req.param("userId");
  if (!UUID_RE.test(targetId)) return err(c, "NOT_FOUND", "user not found");

  const periodRaw = c.req.query("period");
  let periodKey = todayPeriodKey();
  if (periodRaw !== undefined) {
    const parsedPeriod = periodKeySchema.safeParse(periodRaw);
    if (!parsedPeriod.success) return err(c, "VALIDATION", "invalid period");
    periodKey = parsedPeriod.data;
  }

  const db = getDb();
  const [target] = await db
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, targetId))
    .limit(1);
  if (!target) return err(c, "NOT_FOUND", "user not found");
  if (await blockedEitherWay(viewerId, targetId)) return err(c, "NOT_FOUND", "user not found");

  let relationship: FriendshipState = "none";
  let friendsSince: string | null = null;
  if (targetId === viewerId) {
    relationship = "self";
  } else {
    const edge = await friendshipEdge(viewerId, targetId);
    if (edge) {
      relationship = "friends";
      friendsSince = toIsoString(edge.createdAt);
    } else {
      const pendings = await db
        .select({ inviterId: friendRequests.inviterId })
        .from(friendRequests)
        .where(
          and(
            eq(friendRequests.status, "pending"),
            or(
              and(eq(friendRequests.inviterId, viewerId), eq(friendRequests.inviteeId, targetId)),
              and(eq(friendRequests.inviterId, targetId), eq(friendRequests.inviteeId, viewerId)),
            ),
          ),
        );
      if (pendings.some((p) => p.inviterId === viewerId)) relationship = "outbound";
      else if (pendings.length > 0) relationship = "inbound";
    }
  }

  // Knowing someone through a mutual or a link lets you open their profile,
  // not walk their entire network. Reuse the graph read for both lists.
  const friendsVisible = relationship === "friends" || relationship === "self";
  const [mine, theirs, blocked] = await Promise.all([
    friendsOf(viewerId),
    targetId === viewerId ? Promise.resolve(null) : friendsOf(targetId),
    blockedIdsFor(viewerId),
  ]);
  const mineSet = new Set(mine);
  const visibleIds = (theirs ?? mine).filter((id) => !blocked.has(id));
  const nameIds = friendsVisible ? visibleIds : visibleIds.filter((id) => mineSet.has(id));
  const people =
    nameIds.length === 0
      ? []
      : await db
          .select({
            userId: users.id,
            displayName: users.displayName,
            avatarVersion: avatarVersionSql,
          })
          .from(users)
          .where(inArray(users.id, nameIds))
          .orderBy(asc(sql`lower(${users.displayName})`), asc(users.id));
  const mutualFriends: FriendUser[] =
    targetId === viewerId
      ? []
      : people
          .filter((person) => mineSet.has(person.userId))
          .map(({ userId, displayName }) => ({ userId, displayName }));

  if (relationship === "none" && mutualFriends.length === 0) {
    // A valid play link (`/g/:token`) or challenge link (`/c/:token`) for this
    // target vouches the viewer in: the sharer handed out the link, so showing
    // their minimal profile (so the recipient can add them) is exactly the
    // intended flow. Without this a stranger who opens a link would 404 here
    // and couldn't add the sharer. Survives the pokes v2 switch and never expires.
    const vouched = (await resolveVouchOwner(c.req.query("via"))) === targetId;
    // The real admin (impersonating or not) can open anyone's profile: every
    // name on the admin dashboard links here. They still see only what a
    // stranger sees: the game list, no scores and no friend list.
    if (!vouched && !(await isRealAdmin(c.get("impersonatorUserId") ?? viewerId))) {
      return err(c, "NOT_FOUND", "user not found");
    }
  }

  const scoresVisible = relationship === "friends" || relationship === "self";
  let profileGames: FriendProfileGame[];
  {
    const rows = await db
      .select({ game: gameShapeColumns })
      .from(userGames)
      .innerJoin(games, eq(games.id, userGames.gameId))
      .where(eq(userGames.userId, targetId))
      .orderBy(
        sql`${userGames.position} ASC NULLS LAST`,
        asc(userGames.addedAt),
        asc(userGames.gameId),
      );
    const gameIds = rows.map((r) => r.game.id);
    const [scoreRows, viewerGameRows] = await Promise.all([
      gameIds.length === 0 || !scoresVisible
        ? Promise.resolve([])
        : db
            .select({
              gameId: gameScores.gameId,
              scoreRaw: gameScores.scoreRaw,
              scoreValue: gameScores.scoreValue,
              parseStatus: gameScores.parseStatus,
              scoreSummary: gameScores.scoreSummary,
            })
            .from(gameScores)
            .where(
              and(
                eq(gameScores.userId, targetId),
                eq(gameScores.periodKey, periodKey),
                inArray(gameScores.gameId, gameIds),
              ),
            ),
      db.select({ gameId: userGames.gameId }).from(userGames).where(eq(userGames.userId, viewerId)),
    ]);
    const scoreByGame = new Map(scoreRows.map((s) => [s.gameId, s]));
    const viewerGameIds = new Set(viewerGameRows.map((r) => r.gameId));
    profileGames = rows.map((r) => {
      const score = scoreByGame.get(r.game.id);
      return {
        game: toGameShape(r.game),
        viewerHasGame: viewerGameIds.has(r.game.id),
        score: score
          ? {
              scoreRaw: score.scoreRaw,
              scoreValue: score.scoreValue === null ? null : Number(score.scoreValue),
              ...scoreCodeFields(score),
            }
          : null,
      };
    });
  }

  const response: FriendProfileResponse = {
    user: { userId: target.id, displayName: target.displayName },
    relationship,
    friendsSince,
    mutualFriends,
    friends: friendsVisible ? people : null,
    periodKey,
    games: profileGames,
  };
  return ok(c, response);
});

// --- GET /v1/friends/users/:userId/head-to-head — me vs. one friend ---
// Friends only: anyone else (a stranger, a pending request, a block, yourself)
// gets the same 404 as a missing user. `today` is the viewer's local date —
// period keys are client-local, so the range has to end on the client's day.

const headToHeadQuerySchema = z.object({
  range: z.enum(HEAD_TO_HEAD_RANGES).default("30"),
  today: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

friendRoutes.get("/users/:userId/head-to-head", requireAuth, async (c) => {
  const viewerId = c.get("userId");
  const targetId = c.req.param("userId");
  if (!UUID_RE.test(targetId) || targetId === viewerId) {
    return err(c, "NOT_FOUND", "user not found");
  }
  const query = headToHeadQuerySchema.safeParse({
    range: c.req.query("range"),
    today: c.req.query("today"),
  });
  if (!query.success) return err(c, "VALIDATION", "invalid range or today");

  const [target] = await getDb()
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, targetId))
    .limit(1);
  if (!target) return err(c, "NOT_FOUND", "user not found");
  if (await blockedEitherWay(viewerId, targetId)) return err(c, "NOT_FOUND", "user not found");
  if (!(await friendshipEdge(viewerId, targetId))) return err(c, "NOT_FOUND", "user not found");

  const today = query.data.today ?? todayPeriodKey();
  const { from, games: h2hGames } = await loadHeadToHead(
    viewerId,
    targetId,
    query.data.range,
    today,
  );
  // The profile's panel shows only when there is something to compare in any
  // range; a non-empty range or "all" answers that without another query.
  const anyShared =
    h2hGames.length > 0
      ? true
      : query.data.range === "all"
        ? false
        : await anySharedGame(viewerId, targetId, today);
  const response: HeadToHeadResponse = {
    friend: { userId: target.id, displayName: target.displayName },
    range: query.data.range,
    from,
    to: today,
    games: h2hGames,
    anyShared,
  };
  return ok(c, response);
});

// --- DELETE /v1/friends/:userId — unfriend (scores stay, visibility stops) ---

friendRoutes.delete("/:userId", requireAuth, async (c) => {
  const userId = c.get("userId");
  const target = c.req.param("userId");
  if (!UUID_RE.test(target)) return err(c, "NOT_FOUND", "friend not found");
  if (target === userId) return err(c, "VALIDATION", "you can't unfriend yourself");

  await removeFriendship(userId, target);
  return ok(c, { ok: true });
});
