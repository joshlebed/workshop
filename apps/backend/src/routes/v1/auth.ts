import type { AuthImpersonation, AuthProvider } from "@workshop/shared";
import { and, eq, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { type DbUser, userIdentities, users } from "../../db/schema.js";
import { auditUserLabel, isAdminUser, userLabel } from "../../lib/admin.js";
import { getConfig } from "../../lib/config.js";
import {
  createDeviceSession,
  DeviceSessionError,
  revokeDeviceSession,
  rotateDeviceSession,
  setDeviceSessionImpersonation,
} from "../../lib/deviceSessions.js";
import { notifyDiscord } from "../../lib/discord.js";
import { normalizeProviderDisplayName } from "../../lib/displayName.js";
import { imageUrlForClient } from "../../lib/images.js";
import { logger } from "../../lib/logger.js";
import { verifyAppleIdentityToken } from "../../lib/oauth/apple.js";
import { verifyGoogleIdentityToken } from "../../lib/oauth/google.js";
import { OAuthVerifyError, type VerifiedClaims } from "../../lib/oauth/jwks.js";
import { quoteUserText } from "../../lib/opsNotifications.js";
import { rememberAppleAuthorizationCode } from "../../lib/providerRevocation.js";
import {
  clearRefreshCredential,
  isBrowserRequest,
  REFRESH_COOKIE,
  setRefreshCredential,
} from "../../lib/refreshCookie.js";
import { parseJsonBody } from "../../lib/request.js";
import { getRequestClientContext } from "../../lib/requestContext.js";
import { err, ok } from "../../lib/response.js";
import { signSession } from "../../lib/session.js";
import {
  dbLinkOwnerLookup,
  describeSignupAttribution,
  recordSignupAttribution,
  resolveSignupAttribution,
  type SignupAcquisitionInput,
  type SignupAttribution,
  signupAcquisitionSchema,
} from "../../lib/signupAttribution.js";
import { requireAuth } from "../../middleware/auth.js";

export const authRoutes = new Hono();

const appleBodySchema = z.object({
  identityToken: z.string().min(1),
  nonce: z.string().min(1).optional(),
  email: z.string().email().optional(),
  /**
   * Relayed from the Apple credential (first sign-in only). Never fails the
   * sign-in: anything that isn't a usable name (blank, over 40 chars, not a
   * string) is dropped and the user picks one in onboarding. See
   * `normalizeProviderDisplayName` in lib/displayName.ts.
   */
  fullName: z.string().optional().catch(undefined),
  /**
   * One-time code from the Apple credential. Optional — older clients don't
   * send it. When present (and the server-to-server Apple credentials are
   * configured) it's exchanged for a refresh token we keep sealed purely so
   * account deletion can revoke it. See lib/providerRevocation.ts.
   */
  authorizationCode: z.string().min(1).max(2048).optional(),
  acquisition: signupAcquisitionSchema.optional(),
});

const googleBodySchema = z.object({
  idToken: z.string().min(1),
  acquisition: signupAcquisitionSchema.optional(),
});

const impersonateBodySchema = z.object({
  target: z.string().trim().min(1, "target required").max(320, "target too long"),
});

const refreshBodySchema = z
  .object({
    refreshToken: z.string().min(1),
  })
  .optional();

const MANAGED_SESSION_VERSION = "2";

const targetEmailSchema = z.string().email();
const targetUuidSchema = z.string().uuid();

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

function toImpersonationShape(admin: DbUser): AuthImpersonation {
  return {
    adminUserId: admin.id,
    adminEmail: admin.email,
    adminDisplayName: admin.displayName,
  };
}

function wantsManagedSession(c: Context): boolean {
  return c.req.header("X-Workshop-Session-Version") === MANAGED_SESSION_VERSION;
}

function deviceMetadata(c: Context) {
  return {
    platform: c.req.header("X-Workshop-Platform") ?? null,
    appVersion: c.req.header("X-Workshop-App-Version") ?? null,
    userAgent: c.req.header("User-Agent") ?? null,
  };
}

function authBody(
  c: Context,
  input: {
    user: DbUser;
    token: string;
    impersonation: AuthImpersonation | null;
    sessionMode: "legacy" | "managed";
    refreshToken?: string | undefined;
  },
) {
  return {
    user: toUserShape(c, input.user),
    token: input.token,
    refreshToken: input.refreshToken,
    sessionMode: input.sessionMode,
    needsDisplayName: !input.user.displayName,
    impersonation: input.impersonation,
  };
}

function authOk(c: Context, body: ReturnType<typeof authBody>) {
  c.header("Cache-Control", "no-store");
  return ok(c, body);
}

async function issueSignIn(c: Context, user: DbUser) {
  if (!wantsManagedSession(c)) {
    return authOk(
      c,
      authBody(c, {
        user,
        token: signSession(user.id),
        impersonation: null,
        sessionMode: "legacy",
      }),
    );
  }

  const created = await createDeviceSession({ userId: user.id, metadata: deviceMetadata(c) });
  setRefreshCredential(c, created.refreshToken);
  return authOk(
    c,
    authBody(c, {
      user,
      token: signSession(user.id, {
        sessionId: created.session.id,
        sessionVersion: created.session.refreshVersion,
      }),
      refreshToken: isBrowserRequest(c) ? undefined : created.refreshToken,
      impersonation: null,
      sessionMode: "managed",
    }),
  );
}

interface UpsertInput {
  provider: AuthProvider;
  sub: string;
  email: string | null;
  /** Already through `normalizeProviderDisplayName` — never a raw provider value. */
  displayName: string | null;
}

// Resolve a sign-in to a single canonical user, linking accounts by email
// when a verified provider hits an existing email for the first time. The
// resolution order is:
//   1. (provider, sub) hit in `user_identities` → return that user.
//   2. email hit in `users` → attach a new identity row → return that user
//      (this is the "I previously signed in with Apple, now signing in with
//      Google using the same Gmail address" case).
//   3. otherwise → create user + first identity.
// Email match is case-insensitive; providers don't normalise case and our
// schema stores raw email.
async function upsertIdentity({
  provider,
  sub,
  email,
  displayName,
}: UpsertInput): Promise<{ user: DbUser; createdUser: boolean }> {
  const db = getDb();

  const [identity] = await db
    .select({ user: users })
    .from(userIdentities)
    .innerJoin(users, eq(users.id, userIdentities.userId))
    .where(and(eq(userIdentities.provider, provider), eq(userIdentities.providerSub, sub)))
    .limit(1);

  if (identity) {
    const existing = identity.user;
    const patch: Partial<DbUser> = {};
    if (email && !existing.email) patch.email = email;
    if (displayName && !existing.displayName) patch.displayName = displayName;
    if (Object.keys(patch).length === 0) return { user: existing, createdUser: false };
    const [updated] = await db
      .update(users)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(users.id, existing.id))
      .returning();
    return { user: updated ?? existing, createdUser: false };
  }

  if (email) {
    const [emailMatch] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = lower(${email})`)
      .limit(1);
    if (emailMatch) {
      await db.insert(userIdentities).values({ provider, providerSub: sub, userId: emailMatch.id });
      const patch: Partial<DbUser> = {};
      if (displayName && !emailMatch.displayName) patch.displayName = displayName;
      if (Object.keys(patch).length === 0) return { user: emailMatch, createdUser: false };
      const [updated] = await db
        .update(users)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(users.id, emailMatch.id))
        .returning();
      return { user: updated ?? emailMatch, createdUser: false };
    }
  }

  const [created] = await db.insert(users).values({ email, displayName }).returning();
  if (!created) throw new Error("user insert returned no row");
  await db.insert(userIdentities).values({ provider, providerSub: sub, userId: created.id });
  return { user: created, createdUser: true };
}

// Build the operator-channel message for a new signup, saying how they found
// the app (`attribution`, from describeSignupAttribution). Label falls back
// display name → email → id. Returning sign-ins don't ping. Pure so it's
// unit-tested without a DB or Discord (see auth.test.ts).
export function buildSignupNotification(
  user: Pick<DbUser, "id" | "email" | "displayName">,
  provider: AuthProvider,
  attribution?: string,
): { content: string; kind: string } {
  const how = attribution ? ` — ${attribution}` : "";
  return { content: `👋 new signup — ${userLabel(user)} via ${provider}${how}`, kind: "signup" };
}

/** A returning player signed in again (a new device, or after signing out). */
function buildSignInNotification(
  user: Pick<DbUser, "id" | "email" | "displayName">,
  provider: AuthProvider,
): { content: string; kind: string } {
  return {
    content: `🔑 sign-in — ${quoteUserText(userLabel(user), 80)} via ${provider}`,
    kind: "sign_in",
  };
}

export function buildImpersonationNotification(
  admin: Pick<DbUser, "id" | "email" | "displayName">,
  target: Pick<DbUser, "id" | "email" | "displayName">,
): { content: string; kind: string } {
  return {
    content: `🔍 impersonation started: ${auditUserLabel(admin)} -> ${auditUserLabel(target)}`,
    kind: "impersonation",
  };
}

async function userById(userId: string): Promise<DbUser | null> {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return user ?? null;
}

async function targetUserByInput(
  target: string,
): Promise<
  { ok: true; user: DbUser | null } | { ok: false; reason: "invalid_email" | "invalid_user_id" }
> {
  const db = getDb();
  if (target.includes("@")) {
    const parsed = targetEmailSchema.safeParse(target);
    if (!parsed.success) return { ok: false, reason: "invalid_email" };
    const [user] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = lower(${parsed.data})`)
      .limit(1);
    return { ok: true, user: user ?? null };
  }

  const parsed = targetUuidSchema.safeParse(target);
  if (!parsed.success) return { ok: false, reason: "invalid_user_id" };
  const [user] = await db.select().from(users).where(eq(users.id, parsed.data)).limit(1);
  return { ok: true, user: user ?? null };
}

// Log every sign-in and ping the operator: a new signup with how they found
// the app, a returning sign-in as one short line. The
// auth event is logged independently of Discord so a missing admin message
// stays traceable: the log line proves the signup happened and the notify was
// attempted even if the Discord POST later fails (grep `discord notify` for the
// delivery outcome). Discord failures swallow inside notifyDiscord, so this can
// never break the sign-in.
async function notifySignIn(
  user: DbUser,
  provider: AuthProvider,
  createdUser: boolean,
  acquisition: SignupAcquisitionInput | undefined,
): Promise<void> {
  const signup = createdUser ? await attributeSignup(user.id, acquisition) : null;
  logger.info(createdUser ? "new signup" : "sign-in", {
    userId: user.id,
    provider,
    label: user.displayName ?? user.email ?? user.id,
    ...(createdUser
      ? {
          signupSource: signup?.attribution?.source ?? null,
          referredByUserId: signup?.attribution?.referredByUserId ?? null,
          signupContext: signup?.attribution?.context ?? null,
        }
      : {}),
  });
  if (!createdUser) {
    const returning = buildSignInNotification(user, provider);
    await notifyDiscord(returning.content, { kind: returning.kind });
    return;
  }
  const { content, kind } = buildSignupNotification(user, provider, signup?.description);
  await notifyDiscord(content, { kind });
}

// Resolve + persist how a brand-new account found the app (see
// lib/signupAttribution.ts) and phrase it for the ping. Never throws: a failed
// lookup/write is logged and the ping says the attribution is unknown, but the
// sign-in itself always proceeds.
async function attributeSignup(
  userId: string,
  acquisition: SignupAcquisitionInput | undefined,
): Promise<{ attribution: SignupAttribution | null; description: string }> {
  const platform = getRequestClientContext()?.platform ?? null;
  try {
    const attribution = await resolveSignupAttribution(acquisition, userId, dbLinkOwnerLookup());
    if (attribution) await recordSignupAttribution(userId, attribution);
    const referrer = attribution?.referredByUserId
      ? await userById(attribution.referredByUserId)
      : null;
    return {
      attribution,
      description: describeSignupAttribution(
        attribution,
        referrer ? userLabel(referrer) : null,
        platform,
      ),
    };
  } catch (error) {
    logger.warn("signup attribution failed", { error, userId });
    return { attribution: null, description: "attribution lookup failed" };
  }
}

authRoutes.post("/apple", async (c) => {
  const parsed = await parseJsonBody(c, appleBodySchema);
  if (!parsed.ok) return parsed.response;
  const {
    identityToken,
    nonce,
    email: clientEmail,
    fullName,
    authorizationCode,
    acquisition,
  } = parsed.data;

  let claims: VerifiedClaims;
  try {
    const verifyInput: { identityToken: string; nonce?: string } = { identityToken };
    if (nonce !== undefined) verifyInput.nonce = nonce;
    claims = await verifyAppleIdentityToken(verifyInput);
  } catch (e) {
    if (e instanceof OAuthVerifyError) {
      logger.info("apple token rejected", { reason: e.message });
      return err(c, "UNAUTHORIZED", "invalid apple identity token");
    }
    throw e;
  }

  // Apple includes `email` in the JWT for both real addresses and Hide-My-Email
  // relays. The client also forwards email/name explicitly because Apple only
  // emits the human-readable name on first sign-in and not in the JWT itself.
  const tokenEmail = typeof claims.email === "string" ? claims.email : null;
  const email = clientEmail ?? tokenEmail;

  const { user, createdUser } = await upsertIdentity({
    provider: "apple",
    sub: claims.sub,
    email,
    displayName: normalizeProviderDisplayName(fullName),
  });
  await notifySignIn(user, "apple", createdUser, acquisition);

  // Apple's `aud` claim IS the client id the credential was minted for (iOS
  // bundle id or web Services ID), and revocation is per-client — so persist
  // the exact value alongside the token. Best effort; never blocks sign-in.
  if (authorizationCode) {
    const clientId = Array.isArray(claims.aud) ? claims.aud[0] : claims.aud;
    if (clientId) {
      await rememberAppleAuthorizationCode({
        providerSub: claims.sub,
        clientId,
        authorizationCode,
      });
    }
  }

  return issueSignIn(c, user);
});

authRoutes.post("/google", async (c) => {
  const parsed = await parseJsonBody(c, googleBodySchema);
  if (!parsed.ok) return parsed.response;

  let claims: VerifiedClaims;
  try {
    claims = await verifyGoogleIdentityToken({ idToken: parsed.data.idToken });
  } catch (e) {
    if (e instanceof OAuthVerifyError) {
      logger.info("google token rejected", { reason: e.message });
      return err(c, "UNAUTHORIZED", "invalid google identity token");
    }
    throw e;
  }

  const email = typeof claims.email === "string" ? claims.email : null;
  const displayName = normalizeProviderDisplayName(claims.name);

  const { user, createdUser } = await upsertIdentity({
    provider: "google",
    sub: claims.sub,
    email,
    displayName,
  });
  await notifySignIn(user, "google", createdUser, parsed.data.acquisition);

  return issueSignIn(c, user);
});

// An explicit email (tests' scratch users) or the configured dev identity
// (DEV_AUTH_EMAIL — the account the dev seed populates). `{}` is still a 400.
const devBodySchema = z.union([
  z.object({
    email: z.string().email(),
    // Same rule as a provider name: a blank / over-long one signs in nameless.
    displayName: z.string().nullable().optional().catch(undefined),
  }),
  z.object({ identity: z.literal("configured") }),
]);

// Dev-only sign-in for E2E tests. Gated on DEV_AUTH_ENABLED=1. Never enable in prod.
// Uses a stable synthetic `provider_sub` derived from the email so repeat calls
// resolve to the same user.
//
// Deliberately does NOT call notifySignIn: this is the sandbox/E2E auto-sign-in
// path (the web app re-hits it on every boot), and pinging the operator channel
// on each preview load / test run would be pure noise. It no-ops in prod anyway
// (route is disabled) and locally (webhook unset), so a ping here only ever
// fires in a sandbox with the webhook set — exactly where it's least wanted.
authRoutes.post("/dev", async (c) => {
  if (!getConfig().devAuthEnabled) {
    return err(c, "NOT_FOUND", "not found");
  }
  const parsed = await parseJsonBody(c, devBodySchema);
  if (!parsed.ok) return parsed.response;
  const cfg = getConfig();
  const { email, displayName } =
    "email" in parsed.data
      ? parsed.data
      : { email: cfg.devAuthEmail, displayName: cfg.devAuthDisplayName };

  // The dev route reuses the apple provider+synthetic-sub pair so it survives
  // the same path-2 email-link rules as a real OAuth sign-in. On a Neon
  // sandbox branch forked from prod this resolves to the real user record
  // (e.g. joshlebed@gmail.com → existing apple-linked account), so the agent
  // and previews see the same data the human sees.
  const { user } = await upsertIdentity({
    provider: "apple",
    sub: `dev:${email}`,
    email,
    displayName: normalizeProviderDisplayName(displayName),
  });

  logger.info("dev sign-in issued", { userId: user.id, email });
  return issueSignIn(c, user);
});

// Upgrade a still-valid legacy HMAC session in place. This lets existing
// installations adopt managed sessions on their next launch without asking
// the user to authenticate again. A managed access token cannot mint a new
// refresh credential if its original refresh token has been lost or revoked.
authRoutes.post("/session", requireAuth, async (c) => {
  if (c.get("sessionId")) {
    clearRefreshCredential(c);
    return err(c, "UNAUTHORIZED", "invalid or expired session");
  }

  const subjectUserId = c.get("userId");
  const ownerUserId = c.get("impersonatorUserId") ?? subjectUserId;
  const subject = await userById(subjectUserId);
  const owner = ownerUserId === subjectUserId ? subject : await userById(ownerUserId);
  if (!subject || !owner) return err(c, "UNAUTHORIZED", "invalid or expired session");

  const created = await createDeviceSession({
    userId: owner.id,
    impersonatedUserId: owner.id === subject.id ? null : subject.id,
    metadata: deviceMetadata(c),
  });
  const impersonation = owner.id === subject.id ? null : toImpersonationShape(owner);
  setRefreshCredential(c, created.refreshToken);
  return authOk(
    c,
    authBody(c, {
      user: subject,
      token: signSession(subject.id, {
        impersonatorUserId: impersonation ? owner.id : null,
        sessionId: created.session.id,
        sessionVersion: created.session.refreshVersion,
      }),
      refreshToken: isBrowserRequest(c) ? undefined : created.refreshToken,
      impersonation,
      sessionMode: "managed",
    }),
  );
});

authRoutes.post("/refresh", async (c) => {
  const parsed = await parseJsonBody(c, refreshBodySchema, { allowEmpty: true });
  if (!parsed.ok) return parsed.response;
  const browser = isBrowserRequest(c);
  const refreshToken = browser ? getCookie(c, REFRESH_COOKIE) : parsed.data?.refreshToken;
  if (!refreshToken) {
    clearRefreshCredential(c);
    return err(c, "UNAUTHORIZED", "invalid or expired session");
  }

  let rotated: Awaited<ReturnType<typeof rotateDeviceSession>>;
  try {
    rotated = await rotateDeviceSession(refreshToken);
  } catch (error) {
    if (!(error instanceof DeviceSessionError)) throw error;
    if (error.reason === "reused") {
      const platform = c.req.header("X-Workshop-Platform") ?? null;
      // Counted in the daily digest (lib/logWatch.ts); keep the message stable.
      logger.warn("refresh token replay revoked device session", {
        platform,
        userId: error.sessionUserId,
      });
    }
    clearRefreshCredential(c);
    return err(c, "UNAUTHORIZED", "invalid or expired session");
  }
  if (rotated.reissued) {
    // The client presented the previous credential and the current one had
    // never been used: the last rotation's response was lost in flight. Logged
    // at info so the rate is visible; a spike means a client is dropping
    // responses, not that anyone is replaying tokens.
    logger.info("refresh credential re-issued after lost rotation response", {
      platform: c.req.header("X-Workshop-Platform"),
      sessionId: rotated.session.id,
    });
  }

  const owner = await userById(rotated.session.userId);
  const subject = rotated.session.impersonatedUserId
    ? await userById(rotated.session.impersonatedUserId)
    : owner;
  if (!owner || !subject) {
    await revokeDeviceSession(rotated.session.id, rotated.session.userId);
    clearRefreshCredential(c);
    return err(c, "UNAUTHORIZED", "invalid or expired session");
  }

  const impersonation = owner.id === subject.id ? null : toImpersonationShape(owner);
  setRefreshCredential(c, rotated.refreshToken);
  return authOk(
    c,
    authBody(c, {
      user: subject,
      token: signSession(subject.id, {
        impersonatorUserId: impersonation ? owner.id : null,
        sessionId: rotated.session.id,
        sessionVersion: rotated.session.refreshVersion,
      }),
      refreshToken: browser ? undefined : rotated.refreshToken,
      impersonation,
      sessionMode: "managed",
    }),
  );
});

authRoutes.post("/signout", requireAuth, async (c) => {
  const sessionId = c.get("sessionId");
  if (sessionId) {
    const ownerUserId = c.get("impersonatorUserId") ?? c.get("userId");
    await revokeDeviceSession(sessionId, ownerUserId);
  }
  clearRefreshCredential(c);
  return ok(c, { ok: true });
});

authRoutes.post("/impersonate", requireAuth, async (c) => {
  const parsed = await parseJsonBody(c, impersonateBodySchema);
  if (!parsed.ok) return parsed.response;

  const adminUserId = c.get("impersonatorUserId") ?? c.get("userId");
  const admin = await userById(adminUserId);
  if (!admin) return err(c, "UNAUTHORIZED", "invalid or expired session");
  if (!isAdminUser(admin)) return err(c, "FORBIDDEN", "admin access required");

  const targetResult = await targetUserByInput(parsed.data.target);
  if (!targetResult.ok) {
    return err(
      c,
      "VALIDATION",
      targetResult.reason === "invalid_email"
        ? "invalid target email"
        : "target must be an email or user id",
      { code: "INVALID_IMPERSONATION_TARGET" },
    );
  }
  const target = targetResult.user;
  if (!target) return err(c, "NOT_FOUND", "user not found");
  if (target.id === c.get("userId")) {
    return err(c, "VALIDATION", "already signed in as that user", {
      code: "ALREADY_IMPERSONATING_TARGET",
    });
  }

  logger.warn("admin impersonation started", {
    adminUserId: admin.id,
    targetUserId: target.id,
    targetEmail: target.email,
  });
  const notification = buildImpersonationNotification(admin, target);
  await notifyDiscord(notification.content, { kind: notification.kind });

  const sessionId = c.get("sessionId");
  if (sessionId && !(await setDeviceSessionImpersonation(sessionId, admin.id, target.id))) {
    return err(c, "UNAUTHORIZED", "invalid or expired session");
  }
  return authOk(
    c,
    authBody(c, {
      user: target,
      token: signSession(target.id, {
        impersonatorUserId: admin.id,
        sessionId,
        sessionVersion: c.get("sessionVersion"),
      }),
      impersonation: toImpersonationShape(admin),
      sessionMode: sessionId ? "managed" : "legacy",
    }),
  );
});

authRoutes.post("/impersonation/stop", requireAuth, async (c) => {
  const adminUserId = c.get("impersonatorUserId");
  if (!adminUserId) {
    return err(c, "CONFLICT", "not impersonating", { code: "NOT_IMPERSONATING" });
  }

  const admin = await userById(adminUserId);
  if (!admin) return err(c, "UNAUTHORIZED", "invalid or expired session");

  logger.info("admin impersonation stopped", {
    adminUserId: admin.id,
    targetUserId: c.get("userId"),
  });
  const sessionId = c.get("sessionId");
  if (sessionId && !(await setDeviceSessionImpersonation(sessionId, admin.id, null))) {
    return err(c, "UNAUTHORIZED", "invalid or expired session");
  }
  return authOk(
    c,
    authBody(c, {
      user: admin,
      token: signSession(admin.id, { sessionId, sessionVersion: c.get("sessionVersion") }),
      impersonation: null,
      sessionMode: sessionId ? "managed" : "legacy",
    }),
  );
});

authRoutes.get("/me", requireAuth, async (c) => {
  const userId = c.get("userId");
  const u = await userById(userId);
  if (!u) return err(c, "NOT_FOUND", "user not found");
  const impersonatorUserId = c.get("impersonatorUserId");
  const admin = impersonatorUserId ? await userById(impersonatorUserId) : null;
  return ok(c, {
    user: toUserShape(c, u),
    impersonation: admin ? toImpersonationShape(admin) : null,
  });
});
