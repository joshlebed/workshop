import { USER_FLAG_KEYS } from "@workshop/shared/constants";
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import {
  type DbUser,
  feedback,
  letterboxdWatchlistFilms,
  lists,
  userFlags,
  users,
} from "../../db/schema.js";
import { deleteUserAccount } from "../../lib/accountDeletion.js";
import { isAdminUser, userLabel } from "../../lib/admin.js";
import {
  loadDiscoverability,
  recordContactEvent,
  setEmailDiscoverability,
} from "../../lib/contactHandles.js";
import { notifyDiscord } from "../../lib/discord.js";
import { displayNameSchema } from "../../lib/displayName.js";
import {
  avatarVersionSql,
  discardImage,
  imageUrlForClient,
  readImage,
  resolveImageWrite,
} from "../../lib/images.js";
import { logger } from "../../lib/logger.js";
import { recordMilestones } from "../../lib/milestones.js";
import { notifySessionsRevoked } from "../../lib/opsNotifications.js";
import {
  loadRevocableIdentities,
  type ProviderRevocationResult,
  revokeProviderTokens,
} from "../../lib/providerRevocation.js";
import { clearRefreshCredential } from "../../lib/refreshCookie.js";
import { parseJsonBody } from "../../lib/request.js";
import { err, ok } from "../../lib/response.js";
import { revokeAllSessions } from "../../lib/sessionRevocation.js";
import { LetterboxdScrapeError } from "../../lib/sources/letterboxdList.js";
import {
  InvalidLetterboxdUsernameError,
  normalizeLetterboxdUsername,
  syncUserWatchlist,
} from "../../lib/sources/letterboxdWatchlist.js";
import { userFlagKeySchema, userFlagValueSchema } from "../../lib/userFlags.js";
import { requireAuth } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rate-limit.js";

export const userRoutes = new Hono();
export const publicUserRoutes = new Hono();
userRoutes.use("*", requireAuth);

// Clients upload a profile picture as a base64 `data:` URL; where it is kept
// is `lib/avatars.ts`. The picker crops to a square and downscales, so the
// payload stays well under this cap in practice.
const AVATAR_MAX_CHARS = 1_500_000;
export const avatarUrlSchema = z
  .string()
  .max(AVATAR_MAX_CHARS, "profile picture too large")
  .refine(
    (s) => /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s),
    "profile picture must be a base64 data URL",
  );
// The stored value may also come back unchanged: the image URL this API handed
// out. `resolveImageWrite` decides; anything else is rejected there.
const avatarWriteSchema = z.union([avatarUrlSchema, z.string().url().max(2048)]);

const uuidSchema = z.string().uuid();

// Both fields are optional; the client sends only what changed. `avatarUrl: null`
// clears the picture. `.refine` rejects an empty body so a no-op PATCH can't
// silently bump `updated_at`.
const patchMeSchema = z
  .object({
    displayName: displayNameSchema.optional(),
    avatarUrl: avatarWriteSchema.nullable().optional(),
  })
  .refine((v) => v.displayName !== undefined || v.avatarUrl !== undefined, {
    message: "nothing to update",
  });

const connectLetterboxdSchema = z.object({
  username: z.string().min(1, "username required").max(2048, "username too long"),
});

function toUserShape(c: Context, u: DbUser) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    isAdmin: isAdminUser(u),
    avatarUrl: imageUrlForClient(c, u.avatarKey),
    letterboxdUsername: u.letterboxdUsername,
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
  };
}

function toImpersonationTargetShape(u: {
  id: string;
  email: string | null;
  displayName: string | null;
}) {
  if (!u.email) return null;
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
  };
}

// A URL carrying the picture's current version can never show a different
// picture, so the client keeps it for good. The bare URL is fresh for a minute,
// then shown from the client's copy while it is re-checked in the background.
const AVATAR_CACHE_VERSIONED = "public, max-age=31536000, immutable";
const AVATAR_CACHE_UNVERSIONED = "private, max-age=60, stale-while-revalidate=604800";

/**
 * Serves a profile picture. The first query reads only the picture's version
 * (the same `avatarVersion` the standings carry) and is the response's ETag, so
 * a client re-checking its copy gets a 304 and the picture itself is read from
 * image storage only for a client that has no current copy.
 */
publicUserRoutes.get("/:id/avatar", async (c) => {
  const parsed = uuidSchema.safeParse(c.req.param("id"));
  if (!parsed.success) return err(c, "NOT_FOUND", "profile picture not found");
  const userId = parsed.data;

  const db = getDb();
  const [meta] = await db
    .select({ version: avatarVersionSql })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const version = meta?.version;
  if (!version) return err(c, "NOT_FOUND", "profile picture not found");

  const etag = `"${version}"`;
  const cacheControl =
    c.req.query("v") === version ? AVATAR_CACHE_VERSIONED : AVATAR_CACHE_UNVERSIONED;
  const ifNoneMatch = c.req.header("if-none-match");
  if (ifNoneMatch?.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag)) {
    return new Response(null, {
      status: 304,
      headers: { "Cache-Control": cacheControl, ETag: etag },
    });
  }

  const [user] = await db
    .select({ avatarKey: users.avatarKey })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const image = user?.avatarKey ? await readImage(user.avatarKey) : null;
  if (!image) return err(c, "NOT_FOUND", "profile picture not found");

  return new Response(image.body, {
    headers: { "Cache-Control": cacheControl, "Content-Type": image.contentType, ETag: etag },
  });
});

userRoutes.get("/impersonation-targets", async (c) => {
  const userId = c.get("userId");
  const db = getDb();
  const [admin] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!admin) return err(c, "UNAUTHORIZED", "invalid or expired session");
  if (!isAdminUser(admin)) return err(c, "FORBIDDEN", "admin access required");

  const rows = await db
    .select({ id: users.id, email: users.email, displayName: users.displayName })
    .from(users)
    .where(and(isNotNull(users.email), ne(users.id, admin.id)))
    .orderBy(sql`lower(${users.email})`)
    .limit(200);

  return ok(c, { users: rows.map(toImpersonationTargetShape).filter((u) => u !== null) });
});

userRoutes.patch("/me", async (c) => {
  const parsed = await parseJsonBody(c, patchMeSchema);
  if (!parsed.ok) return parsed.response;
  const userId = c.get("userId");
  const db = getDb();
  const patch: Partial<Pick<DbUser, "displayName" | "avatarKey">> & {
    updatedAt: Date;
  } = { updatedAt: new Date() };
  if (parsed.data.displayName !== undefined) patch.displayName = parsed.data.displayName;

  // The picture is written to storage before the row points at it, and the
  // one it replaces is removed only after the row has moved on.
  let previousKey: string | null = null;
  if (parsed.data.avatarUrl !== undefined) {
    const [current] = await db
      .select({ key: users.avatarKey })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!current) return err(c, "NOT_FOUND", "user not found");
    const write = await resolveImageWrite("avatars", userId, parsed.data.avatarUrl, current.key);
    if (!write.ok) {
      return write.reason === "unavailable"
        ? err(c, "INTERNAL", "profile pictures are unavailable right now", undefined, 503)
        : err(c, "VALIDATION", "profile picture must be a base64 data URL");
    }
    if (write.changed) {
      if (current.key !== write.key) previousKey = current.key;
      patch.avatarKey = write.key;
    }
  }
  const [updated] = await db.update(users).set(patch).where(eq(users.id, userId)).returning();
  if (!updated) return err(c, "NOT_FOUND", "user not found");
  await discardImage(previousKey);
  return ok(c, { user: toUserShape(c, updated) });
});

// --- User flags (durable per-user key/value state: dismissals, adoption markers) ---

/**
 * All of the caller's flags in one map. Small by construction (bounded keys,
 * ≤2KB values, one row per key), so no pagination.
 */
userRoutes.get("/me/flags", async (c) => {
  const userId = c.get("userId");
  const db = getDb();
  const rows = await db
    .select({ key: userFlags.key, value: userFlags.value })
    .from(userFlags)
    .where(eq(userFlags.userId, userId));
  const flags: Record<string, unknown> = {};
  for (const row of rows) flags[row.key] = row.value;
  return ok(c, { flags });
});

const putFlagSchema = z.object({ value: userFlagValueSchema });

function hasCompletedAt(value: unknown): boolean {
  return typeof value === "object" && value !== null && "completedAt" in value;
}

/** Set (upsert) one flag. Client-owned flags only carry client-authored state;
 * server-authored markers (e.g. `games.share-extension-score`) are also
 * writable here by their owner — harmless, since flags are self-scoped and
 * only ever gate that same user's UI. */
userRoutes.put(
  "/me/flags/:key",
  rateLimit({
    family: "v1.users.flags",
    limit: 30,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const key = userFlagKeySchema.safeParse(c.req.param("key"));
    if (!key.success) return err(c, "VALIDATION", "invalid flag key");
    const parsed = await parseJsonBody(c, putFlagSchema);
    if (!parsed.ok) return parsed.response;

    const userId = c.get("userId");
    const db = getDb();
    const now = new Date();
    await db
      .insert(userFlags)
      .values({ userId, key: key.data, value: parsed.data.value, updatedAt: now })
      .onConflictDoUpdate({
        target: [userFlags.userId, userFlags.key],
        set: { value: parsed.data.value, updatedAt: now },
      });
    // Finishing the share-sheet walkthrough is the share-setup milestone.
    if (key.data === USER_FLAG_KEYS.shareSheetAnnouncement && hasCompletedAt(parsed.data.value)) {
      await recordMilestones(userId, ["share_setup_completed"], db);
    }
    return ok(c, { key: key.data, value: parsed.data.value });
  },
);

// --- "Let friends find me" (contacts spike #3, lib/contactHandles.ts) ---

userRoutes.get("/me/discoverability", async (c) => {
  const state = await loadDiscoverability(c.get("userId"));
  if (!state) return err(c, "NOT_FOUND", "user not found");
  return ok(c, state);
});

// Only the account email can be opted in. A phone number needs OTP
// verification first (not built): an unverified number would let anyone claim
// someone else's number and be "found" as them.
const putDiscoverabilitySchema = z.object({ email: z.boolean() }).strict();

userRoutes.put(
  "/me/discoverability",
  rateLimit({
    family: "v1.users.discoverability",
    limit: 20,
    windowSec: 3600,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const parsed = await parseJsonBody(c, putDiscoverabilitySchema);
    if (!parsed.ok) return parsed.response;
    const userId = c.get("userId");
    const result = await setEmailDiscoverability(userId, parsed.data.email);
    if (!result.ok) {
      return result.reason === "no_email"
        ? err(c, "VALIDATION", "this account has no email address to be found by", {
            code: "NO_EMAIL",
          })
        : err(c, "NOT_FOUND", "user not found");
    }
    await recordContactEvent(userId, {
      event: parsed.data.email ? "discoverable_on" : "discoverable_off",
      detail: "email",
    });
    return ok(c, result.state);
  },
);

// --- Letterboxd connection (account-level, reused by every match list) ---

/**
 * Connect (or change) the account-level Letterboxd username. Accepts a bare
 * username, "@name", or any letterboxd.com profile/watchlist URL. Validates
 * the watchlist is publicly reachable by running the initial watchlist sync
 * inline — a private/missing watchlist rejects with a stable code instead of
 * silently storing a username that can never sync.
 */
userRoutes.put(
  "/me/letterboxd",
  rateLimit({
    family: "v1.users.letterboxd-connect",
    limit: 5,
    windowSec: 60,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    const parsed = await parseJsonBody(c, connectLetterboxdSchema);
    if (!parsed.ok) return parsed.response;
    const userId = c.get("userId");

    let username: string;
    try {
      username = normalizeLetterboxdUsername(parsed.data.username);
    } catch (e) {
      if (e instanceof InvalidLetterboxdUsernameError) {
        return err(c, "VALIDATION", "invalid Letterboxd username", {
          code: "INVALID_LETTERBOXD_USERNAME",
        });
      }
      throw e;
    }

    const db = getDb();
    let filmCount = 0;
    try {
      const result = await syncUserWatchlist({ userId, username, db });
      filmCount = result.filmCount;
    } catch (e) {
      if (e instanceof LetterboxdScrapeError) {
        const code =
          e.status === 404
            ? "LETTERBOXD_USER_NOT_FOUND"
            : e.status === 403
              ? "LETTERBOXD_WATCHLIST_PRIVATE"
              : "LETTERBOXD_FETCH_FAILED";
        logger.warn("letterboxd connect failed", { userId, username, status: e.status });
        return err(c, "VALIDATION", "could not read that Letterboxd watchlist", { code });
      }
      throw e;
    }

    const [updated] = await db
      .update(users)
      .set({
        letterboxdUsername: username,
        letterboxdConnectedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();
    if (!updated) return err(c, "NOT_FOUND", "user not found");
    return ok(c, { user: toUserShape(c, updated), filmCount });
  },
);

/** Disconnect Letterboxd — clears the username and the cached watchlist. */
userRoutes.delete("/me/letterboxd", async (c) => {
  const userId = c.get("userId");
  const db = getDb();
  const [updated] = await db
    .update(users)
    .set({ letterboxdUsername: null, letterboxdSyncedAt: null, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning();
  if (!updated) return err(c, "NOT_FOUND", "user not found");
  await db.delete(letterboxdWatchlistFilms).where(eq(letterboxdWatchlistFilms.userId, userId));
  return ok(c, { user: toUserShape(c, updated) });
});

// Sign out of every device — bumps `sessions_invalidated_at` so every existing
// session token for this user is rejected on its next request. The user has
// to sign in again to mint a fresh token.
/**
 * Permanent account deletion (App Store Review Guideline 5.1.1(v)).
 *
 * Self-only: the subject is always the authenticated `userId`; there is no
 * target parameter, so no caller can delete anyone else. Blocked while an admin
 * is impersonating — the session's real owner is not the account on screen, and
 * an impersonated delete would destroy a user's data under someone else's hand.
 *
 * Order matters. Identity rows are read first (they hold the sealed Apple
 * refresh token), then the transactional delete runs, then provider revocation
 * is attempted. A revocation failure cannot leave the user stuck: their data is
 * already gone and the response reports the real per-provider outcome. See
 * lib/providerRevocation.ts for the full failure semantics.
 *
 * Because Workshop and HighScore share one `users` row, this deletes the
 * account across both apps — the client says so before asking to confirm.
 */
userRoutes.delete("/me", async (c) => {
  if (c.get("impersonatorUserId")) {
    return err(c, "FORBIDDEN", "stop impersonating before deleting an account", {
      code: "IMPERSONATION_ACTIVE",
    });
  }

  const userId = c.get("userId");
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return err(c, "NOT_FOUND", "user not found");

  const identities = await loadRevocableIdentities(userId);
  // The account's lists are deleted with it; note their cover photos first so
  // the stored pictures go too.
  const ownedCovers = await db
    .select({ key: lists.coverPhotoKey })
    .from(lists)
    .where(and(eq(lists.ownerId, userId), isNotNull(lists.coverPhotoKey)));
  // Feedback rows go with the account; so do the images attached to them.
  const feedbackImages = await db
    .select({ keys: feedback.imageKeys })
    .from(feedback)
    .where(eq(feedback.userId, userId));
  const counts = await deleteUserAccount(userId);
  if (counts.users === 0) return err(c, "NOT_FOUND", "user not found");

  logger.warn("account deleted", { userId, ...counts });
  await discardImage(user.avatarKey);
  for (const { key } of ownedCovers) await discardImage(key);
  for (const { keys } of feedbackImages) for (const key of keys) await discardImage(key);
  clearRefreshCredential(c);

  const providerRevocations: ProviderRevocationResult[] = await revokeProviderTokens(identities, {
    userId,
  });
  await notifyDiscord(
    `💣 account deleted — ${userLabel(user)} (${describeRevocations(providerRevocations)})`,
    { kind: "account_deleted" },
  );

  c.header("Cache-Control", "no-store");
  return ok(c, { ok: true, deletedUserId: userId, providerRevocations });
});

function describeRevocations(results: ProviderRevocationResult[]): string {
  if (results.length === 0) return "no linked providers";
  return results.map((r) => `${r.provider}: ${r.status}`).join(", ");
}

userRoutes.delete("/me/sessions", async (c) => {
  const userId = c.get("userId");
  await revokeAllSessions(userId);
  await notifySessionsRevoked(userId);
  return ok(c, { ok: true });
});
