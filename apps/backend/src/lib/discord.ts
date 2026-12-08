// Discord webhook notifier for operator-facing events (signups, safety, jobs).
// Posts to one of three channel webhooks, chosen from the message's `kind`
// (lib/discordChannels.ts): #highscore-alerts, #highscore-usage, or
// #workshop-admin (DISCORD_NOTIFY_WEBHOOK_URL, also the fallback).
// A webhook URL is itself the secret — there's no separate auth header — so
// we keep it in SSM SecureString and read it from the Lambda env at runtime.
//
// We await the POST (rather than fire-and-forget) because Lambda freezes the
// container after the response is returned, and an unawaited promise would be
// killed mid-flight. A 1.5s AbortSignal caps each attempt so a Discord outage
// can't add much to a signup/list-create. Failures log and swallow — Discord
// being down must never break a user request.
//
// Every outcome is logged so the signup→notify pipeline is observable from
// CloudWatch alone: a missing admin message can be triaged to "no event
// happened", "webhook not configured", or "Discord rejected it" without
// guessing. The success path logs too — previously the whole pipeline was
// silent on success, so "no message appeared" was indistinguishable from
// "the notifier never ran". Pass `kind` to tag which notification it was.
//
// When the env var is empty (local dev by default), the helper no-ops, so
// callers can sprinkle `await notifyDiscord(...)` without guards.

import { getConfig } from "./config.js";
import { channelForKind, webhookUrlForChannel } from "./discordChannels.js";
import { logger } from "./logger.js";
import { describeRequestClient, getRequestClientContext } from "./requestContext.js";

const TIMEOUT_MS = 1500;
// One retry, but only when the first attempt provably did NOT post: a 429 /
// 500 / 502 / 503 answer, or a failure to even connect. Discord webhooks have
// no idempotency key, so retrying an attempt whose outcome is unknown — our
// timeout firing, a reset mid-response, a 504 — duplicates the message when
// the first one actually landed (2026-10-08: a first-score ping took >1.5s,
// was delivered, then re-sent by the retry). An ambiguous failure is logged
// and dropped instead: a rare missing ping beats a routine duplicate.
const MAX_ATTEMPTS = 2;
const RETRY_BACKOFF_MS = 400;

interface NotifyOptions {
  /** Short tag for logs/triage, e.g. "signup" or "new_list". */
  kind?: string;
  /** Injectable fetch for tests. */
  fetcher?: typeof fetch;
  /**
   * Append the requesting client (`Workshop · iOS 1.4.0`) read from the
   * per-request AsyncLocalStorage context. Default on — every operator ping
   * should say which app/platform/build did the thing. Pass `false` for
   * messages with no human client behind them.
   */
  withClient?: boolean;
}

/**
 * Suffix a message with the requesting client, when known. Exported so the
 * format is unit-testable without a webhook; `notifyDiscord` applies it.
 */
export function withClientSuffix(content: string, client = describeRequestClient()): string {
  return client ? `${content} · ${client}` : content;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503;
}

// Connection-phase errors: the request body never left this host. undici's
// fetch throws `TypeError("fetch failed")` with the socket error as `cause`.
const NOT_SENT_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function isNotSentError(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
  return typeof code === "string" && NOT_SENT_CODES.has(code);
}

/** Resolves true when Discord accepted the message. Never throws. */
export async function notifyDiscord(content: string, opts: NotifyOptions = {}): Promise<boolean> {
  const { kind = "generic", fetcher = fetch, withClient = true } = opts;
  const channel = channelForKind(kind, getRequestClientContext()?.client ?? null);
  const url = webhookUrlForChannel(channel, getConfig());
  if (!url) {
    // Expected in local dev; a real clue in prod (webhook env unset/cleared).
    logger.info("discord notify skipped: webhook not configured", { kind, channel });
    return false;
  }
  const message = withClient ? withClientSuffix(content) : content;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetcher(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Pings quote names and text app users wrote. Nothing here is meant
        // to mention anyone, so Discord is told to ping no one, whatever the
        // text contains.
        body: JSON.stringify({ content: message, allowed_mentions: { parse: [] } }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) {
        logger.info("discord notify sent", { kind, channel, status: res.status, attempt });
        return true;
      }
      const body = await res.text().catch(() => "");
      const retryable = isRetryableStatus(res.status) && attempt < MAX_ATTEMPTS;
      logger.warn("discord notify non-2xx", {
        kind,
        channel,
        status: res.status,
        body,
        attempt,
        willRetry: retryable,
      });
      if (!retryable) return false;
    } catch (error) {
      const willRetry = isNotSentError(error) && attempt < MAX_ATTEMPTS;
      logger.warn("discord notify threw", { kind, channel, error, attempt, willRetry });
      if (!willRetry) return false;
    }
    await sleep(RETRY_BACKOFF_MS);
  }
  return false;
}
