import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { METHOD_NAME_ALL } from "hono/router";
import { takeDbBytes } from "../db/egress.js";
import { callerIp } from "../lib/clientIp.js";
import { flushLogAlerts } from "../lib/logAlerts.js";
import { logger } from "../lib/logger.js";
import { redactTokenUrl } from "../lib/logRedaction.js";
import {
  requestClientContextFromHeaders,
  runWithRequestClientContext,
} from "../lib/requestContext.js";
import { recordUserActivity } from "../lib/userActivity.js";

declare module "hono" {
  interface ContextVariableMap {
    requestId: string;
  }
}

const MAX_UA = 300;
const MAX_URL = 200;
const MAX_VERSION = 32;

// Diagnostic metadata only. Accept Apple's shared model codes (also Expo's
// fallback name for new models) and simulator values, never a free-form device name.
function deviceLogFields(header: (name: string) => string | undefined) {
  const model = header("x-workshop-device-model");
  const modelId = header("x-workshop-device-model-id");
  const os = header("x-workshop-os-version");
  return {
    device_model:
      model && /^(?:i(?:Phone|Pad|Pod)[A-Za-z0-9 .(),-]{0,56}|Simulator iOS)$/.test(model)
        ? model
        : undefined,
    device_model_id:
      modelId && /^(?:i(?:Phone|Pad|Pod)\d{1,3},\d{1,3}|arm64|x86_64|i386)$/.test(modelId)
        ? modelId
        : undefined,
    os_version: os && /^\d{1,3}(?:\.\d{1,3}){0,2}$/.test(os) ? os : undefined,
  };
}

function truncate(value: string | undefined, max: number): string | undefined {
  if (!value) return undefined;
  return value.length > max ? value.slice(0, max) : value;
}

/**
 * Best-effort platform classifier when the client didn't set
 * `X-Workshop-Platform`. The first-party app sends the header explicitly so this
 * branch only fires for curl, scrapers, OG previewers, etc.
 */
function detectPlatform(userAgent: string | undefined): string {
  if (!userAgent) return "unknown";
  const ua = userAgent.toLowerCase();
  if (ua.includes("workshop")) return "ios";
  if (ua.includes("okhttp")) return "android";
  if (ua.includes("expo")) return "expo";
  if (ua.includes("facebookexternalhit") || ua.includes("twitterbot") || ua.includes("slackbot")) {
    return "bot";
  }
  if (ua.includes("mozilla")) return "web";
  return "other";
}

/**
 * The route template a request was for, such as `/v1/games/:id/scores`.
 *
 * `routePath(c)` is no use here: since Hono 5 it names the layer that calls it,
 * so after `next()` it is this middleware's own `/*`. `routePath(c, -1)` is the
 * last match in registration order, which for `/v1/lists/:id` is the `/v1/lists/*`
 * auth guard of a router mounted later. The handler that answers is the first
 * match registered for a method, because `use()` registers for all of them.
 *
 * A request refused by middleware gets the route it asked for. With no handler
 * to name (a 404 or a preflight) it is the last middleware pattern that matched.
 */
function requestRoute(c: Context): string | undefined {
  const matched = matchedRoutes(c);
  return (matched.find((r) => r.method !== METHOD_NAME_ALL) ?? matched.at(-1))?.path;
}

/**
 * Structured per-request log line. Mounted ahead of every other middleware so
 * the `userId`, `status`, and timing are all captured even when downstream
 * handlers throw and the global `onError` builds the response.
 */
export const requestLog: MiddlewareHandler = async (c, next) => {
  const start = Date.now();
  const requestId =
    c.req.header("x-amzn-trace-id") ?? c.req.header("x-request-id") ?? crypto.randomUUID();
  c.set("requestId", requestId);

  // Enter the per-request client context (app / platform / version) so deep
  // helpers like the operator notifier can read it without `c` being threaded.
  const clientContext = requestClientContextFromHeaders((name) => c.req.header(name));

  try {
    await runWithRequestClientContext(clientContext, () => next());
  } finally {
    const userAgent = c.req.header("user-agent");
    const platformHeader = c.req.header("x-workshop-platform");
    const appVersion = c.req.header("x-workshop-app-version");
    const status = c.res?.status ?? 0;
    const userId = c.get("userId");

    // DAU/MAU source for the admin dashboard. Impersonated requests are the
    // admin acting as someone else, not that person using the app; failed
    // requests (5xx) are not usage either.
    if (userId && !c.get("impersonatorUserId") && status > 0 && status < 500) {
      await recordUserActivity(userId, clientContext);
    }

    logger.info("request", {
      kind: "request",
      request_id: requestId,
      method: c.req.method,
      // Challenge tokens are credentials: logged as `:token` (lib/logRedaction.ts).
      path: redactTokenUrl(c.req.path),
      route: requestRoute(c),
      status,
      duration_ms: Date.now() - start,
      db_bytes: takeDbBytes(),
      user_id: c.get("userId") ?? null,
      // Present only when an admin is acting as `user_id`, so per-account
      // numbers built from this log can leave those requests out.
      impersonated: c.get("impersonatorUserId") ? true : undefined,
      client: clientContext.client,
      platform: platformHeader ?? detectPlatform(userAgent),
      app_version: truncate(appVersion, MAX_VERSION),
      ...(clientContext.client === "highscore" && platformHeader === "ios"
        ? deviceLogFields((name) => c.req.header(name))
        : {}),
      ip: callerIp(c) ?? "unknown",
      origin: truncate(c.req.header("origin"), MAX_URL),
      referer: truncate(redactTokenUrl(c.req.header("referer")), MAX_URL),
      user_agent: truncate(userAgent, MAX_UA),
    });
    // Watched failures this request logged and swallowed (lib/logAlerts.ts),
    // sent before Lambda freezes the container. Inside the client context so
    // a Workshop request's alert goes to the Workshop channel.
    await runWithRequestClientContext(clientContext, () => flushLogAlerts());
  }
};
