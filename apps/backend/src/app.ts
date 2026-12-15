import { DrizzleQueryError } from "drizzle-orm/errors";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger as honoLogger } from "hono/logger";
import { callerIpKey } from "./lib/clientIp.js";
import { installLogAlerts } from "./lib/logAlerts.js";
import { logger } from "./lib/logger.js";
import { redactTokenUrl } from "./lib/logRedaction.js";
import { err } from "./lib/response.js";
import { rateLimit } from "./middleware/rate-limit.js";
import { requestLog } from "./middleware/request-log.js";
import { discordInteractionRoutes } from "./routes/discordInteractions.js";
import { healthRoutes } from "./routes/health.js";
import { activityRoutes } from "./routes/v1/activity.js";
import { adminRoutes } from "./routes/v1/admin.js";
import { authRoutes } from "./routes/v1/auth.js";
import { challengeLinkMintRoutes, challengeLinkRoutes } from "./routes/v1/challengeLinks.js";
import { clientRoutes } from "./routes/v1/client.js";
import { feedbackRoutes } from "./routes/v1/feedback.js";
import { friendRoutes } from "./routes/v1/friends.js";
import { gameIconRoutes } from "./routes/v1/gameIcons.js";
import { gameShareRoutes } from "./routes/v1/gameShare.js";
import { gameRoutes } from "./routes/v1/games.js";
import { imageRoutes } from "./routes/v1/images.js";
import { inboxRoutes } from "./routes/v1/inbox.js";
import { inviteRoutes, publicInviteRoutes } from "./routes/v1/invites.js";
import { itemRoutes } from "./routes/v1/items.js";
import { itemAcceptRoutes, listLetterboxdRoutes } from "./routes/v1/letterboxd.js";
import { linkPreviewRoutes } from "./routes/v1/link-preview.js";
import { listRoutes, publicListRoutes } from "./routes/v1/lists.js";
import { meRoutes } from "./routes/v1/me.js";
import { memberRoutes } from "./routes/v1/members.js";
import { moderationRoutes } from "./routes/v1/moderation.js";
import { searchRoutes } from "./routes/v1/search.js";
import { sourcePreviewRoutes } from "./routes/v1/sources.js";
import { telemetryRoutes } from "./routes/v1/telemetry.js";
import { publicUserRoutes, userRoutes } from "./routes/v1/users.js";
import { listViewRoutes } from "./routes/v1/views.js";
import { webhookRoutes } from "./routes/v1/webhooks.js";

// CORS allowlist. Native clients send no Origin and are unaffected; this only
// constrains browsers. Cloudflare Pages branch previews and localhost dev are
// allowed. The Niteshift sandbox web app proxies through `/api` same-origin
// (see packages/api-client/src/config.ts), so its preview host isn't listed here.
const STATIC_ALLOWED_ORIGINS = new Set<string>([
  "https://workshop-a2v.pages.dev",
  // HighScore production web (Cloudflare Pages custom domain). Inert until the
  // HighScore client exists — see docs/highscore-migration-plan.md phase 1.
  "https://highscore.live",
  // HighScore's Expo web dev server (`pnpm dev:highscore` / `HIGHSCORE=1 pnpm dev`).
  // :8082, not Expo's default :8081, which Amp orbs reserve (same port everywhere).
  "http://localhost:8082",
  "http://localhost:8787",
  "http://127.0.0.1:8082",
  // Workshop's Expo web dev server (`pnpm dev`).
  "http://localhost:8083",
  "http://127.0.0.1:8083",
]);

// Cloudflare Pages gives each project a `<project>.pages.dev` apex plus a
// `<branch>.<project>.pages.dev` per-branch preview. Workshop's project is
// literally named `workshop-a2v`, so its pattern is pinned exactly.
//
// HighScore's Pages project doesn't exist yet (OP-7). `highscore.pages.dev`
// may already be taken globally, in which case the project lands as
// `highscore-<suffix>` — the same reason Workshop is `workshop-a2v`. The
// pattern below tolerates an optional short suffix so branch previews work the
// day the project is created, without a backend deploy.
//
// TODO(OP-7): once the project name is known, pin `HIGHSCORE_PAGES_PREVIEW` to
// the exact project (e.g. /^https:\/\/[a-z0-9-]+\.highscore-abc\.pages\.dev$/)
// and drop the optional-suffix group. `*.pages.dev` names are globally unique
// across Cloudflare accounts, so the tolerant form could match a stranger's
// project of a similar name.
const HIGHSCORE_PAGES_PREVIEW = /^https:\/\/[a-z0-9-]+\.highscore(-[a-z0-9]{1,16})?\.pages\.dev$/;

const ALLOWED_ORIGIN_PATTERNS: readonly RegExp[] = [
  /^https:\/\/[a-z0-9-]+\.workshop-a2v\.pages\.dev$/,
  // HighScore Pages apex (`highscore.pages.dev` / `highscore-<suffix>.pages.dev`).
  /^https:\/\/highscore(-[a-z0-9]{1,16})?\.pages\.dev$/,
  HIGHSCORE_PAGES_PREVIEW,
];

export function isAllowedOrigin(origin: string): boolean {
  if (STATIC_ALLOWED_ORIGINS.has(origin)) return true;
  return ALLOWED_ORIGIN_PATTERNS.some((p) => p.test(origin));
}

export function buildApp() {
  const app = new Hono();
  installLogAlerts();

  // First so it wraps every other middleware and captures status + userId
  // after downstream handlers (and the global onError handler) run.
  app.use("*", requestLog);

  app.use(
    "*",
    cors({
      origin: (origin) => (origin && isAllowedOrigin(origin) ? origin : null),
      allowHeaders: [
        "Content-Type",
        "Authorization",
        "X-Workshop-Platform",
        "X-Workshop-App-Version",
        "X-Workshop-Client",
        "X-Workshop-Session-Version",
      ],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      credentials: true,
      maxAge: 600,
    }),
  );

  app.use(
    "*",
    honoLogger((msg) => logger.debug(redactTokenUrl(msg))),
  );

  app.onError((e, c) => {
    // Log the full unwrapped chain server-side so debugging stays easy, but
    // return a generic message to the client — Drizzle/Postgres exception
    // text leaks schema details (column names, constraint definitions, SQL
    // fragments) that callers don't need. The request_id is the bridge:
    // operators grep the log for it to find the real cause.
    const requestId = c.get("requestId");
    logger.error("unhandled error", {
      error: e,
      root_error: unwrapRootError(e),
      path: redactTokenUrl(c.req.path),
      request_id: requestId,
    });
    return err(c, "INTERNAL", "internal server error", { requestId });
  });

  app.notFound((c) => err(c, "NOT_FOUND", "not found"));

  app.get("/", (c) => c.json({ service: "workshop-api" }));
  app.route("/health", healthRoutes);
  // Discord-signed bot callbacks (#workshop-admin → Niteshift). No auth/CORS: server-to-server.
  app.route("/discord", discordInteractionRoutes);

  app.use(
    "/v1/auth/*",
    rateLimit({
      family: "v1.auth",
      limit: 30,
      windowSec: 60,
      key: callerIpKey,
    }),
  );

  app.route("/v1/auth", authRoutes);
  app.route("/v1/images", imageRoutes);
  app.route("/v1/users", publicUserRoutes);
  app.route("/v1/users", userRoutes);
  app.route("/v1", moderationRoutes);
  app.route("/v1", publicListRoutes);
  app.route("/v1/lists", listRoutes);
  app.route("/v1/lists", memberRoutes);
  app.route("/v1/lists", listViewRoutes);
  app.route("/v1/lists", listLetterboxdRoutes);
  app.route("/v1/items", itemRoutes);
  app.route("/v1/items", itemAcceptRoutes);
  // Games surface (spec §3) — flag-gated inside the router (404 when off).
  app.route("/v1/games", gameRoutes);
  // `POST /v1/games/:id/challenge-link`: after `gameRoutes`, so it runs behind
  // that router's flag gate, sunset and `requireAuth` (its `use("*")`).
  app.route("/v1/games", challengeLinkMintRoutes);
  // Distinct mount (not `/v1/games/...`) so it doesn't inherit gameRoutes'
  // blanket `requireAuth` — the resolve route is optional-auth (link crawlers).
  app.route("/v1/game-share", gameShareRoutes);
  // Challenge links (`/c/:token`): same reason, the resolve is optional-auth.
  app.route("/v1/challenge-links", challengeLinkRoutes);
  // Our copy of each game's icon, for the preview card renderer (no session).
  app.route("/v1/game-icons", gameIconRoutes);
  app.route("/v1/friends", friendRoutes);
  app.route("/v1/me", meRoutes);
  app.route("/v1/inbox", inboxRoutes);
  app.route("/v1/search", searchRoutes);
  app.route("/v1/link-preview", linkPreviewRoutes);
  app.route("/v1/activity", activityRoutes);
  app.route("/v1/admin", adminRoutes);
  app.route("/v1/feedback", feedbackRoutes);
  app.route("/v1/client", clientRoutes);
  app.route("/v1/sources", sourcePreviewRoutes);
  app.route("/v1/telemetry", telemetryRoutes);
  // Inbound webhooks for push-driven sources. No auth — signature
  // verification on a per-source shared secret is the auth (§3.6).
  app.route("/v1", webhookRoutes);
  app.route("/v1", publicInviteRoutes);
  app.route("/v1", inviteRoutes);

  return app;
}

function unwrapRootError(e: unknown): unknown {
  if (!(e instanceof Error)) return e;
  let cur: unknown = e;
  for (let i = 0; i < 5; i++) {
    if (cur instanceof DrizzleQueryError && cur.cause) {
      cur = cur.cause;
      continue;
    }
    if (cur instanceof Error && cur.cause instanceof Error) {
      cur = cur.cause;
      continue;
    }
    break;
  }
  return cur;
}
