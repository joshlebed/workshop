import type { MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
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
      route: routePath(c),
      status,
      duration_ms: Date.now() - start,
      user_id: c.get("userId") ?? null,
      client: clientContext.client,
      platform: platformHeader ?? detectPlatform(userAgent),
      app_version: truncate(appVersion, MAX_VERSION),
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
