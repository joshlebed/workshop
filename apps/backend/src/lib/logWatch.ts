// What happens to a log line beyond CloudWatch. The operator picked these
// lists from an inventory of every message the API logs; anything in neither
// list stays a log line only.
//
// Matching is on the exact `msg`, so renaming a message here or at its call
// site silently drops it from Discord. Change both together.

/**
 * Pinged to #highscore-alerts when logged (lib/logAlerts.ts). Failures that
 * may need a code fix or an operator action. `unhandled error` is absent on
 * purpose: every 5xx already raises the `api-5xx` alarm.
 */
export const ALERT_LOG_MESSAGES: ReadonlySet<string> = new Set([
  "apple token revocation failed after account deletion",
  "client crash reported",
  "expo push chunk failed",
  "failed to open source secrets",
  "feedback build started but its record was not updated",
  "game code sandbox failed",
  "game code sandbox worker error",
  "game code sandbox worker failed to start",
  "game code scoring threw",
  "game code unavailable for a score post",
  "google books search failed",
  "health db check failed",
  "jev non-2xx",
  "niteshift webhook non-2xx",
  "niteshift webhook threw",
  "nudge push chunk failed",
  "nudge push failed",
  "openai non-2xx",
  "play reminder push chunk failed",
  "recompute adjusted after rollback failed",
  "recompute adjusted after teach failed",
  "scheduled sync failed",
  "spotify token fetch failed",
  "teach llm budget check failed",
  "teach llm daily budget exhausted",
  "tmdb search failed",
]);

/**
 * Counted in the daily digest from the log (jobs/digestLogCounts.ts). Things
 * worth knowing happened, none worth a ping each.
 */
export const DIGEST_LOG_MESSAGES: ReadonlySet<string> = new Set([
  "apple authorization code exchange failed",
  "db connection retry",
  "discord bot config invalid",
  "discord bot config is not JSON",
  "discord bot config: SSM read failed",
  "discord merged: GitHub read failed",
  "discord notify non-2xx",
  "discord notify threw",
  "discord task update threw",
  "discord thread create failed",
  "discord thread create threw",
  "failed to record user activity",
  "feedback build config is not JSON",
  "feedback build config: SSM read failed",
  "feedback build config: webhook host refused",
  "feedback build webhook non-2xx",
  "feedback build webhook threw",
  "game recognition failed",
  "game recognition shadow",
  "image object delete failed",
  "item content validation failed",
  "item link-preview refresh failed",
  "jev call failed",
  "jev response failed validation",
  "letterboxd connect failed",
  "letterboxd film info fetch failed",
  "letterboxd scrape failed",
  "letterboxd watchlist refresh failed during match sync",
  "letterboxd watchlist truncated at page cap",
  "link-preview fetch failed",
  "metadata cache write failed",
  "milestone write failed",
  "neon quota: mark not saved, may repeat tomorrow",
  "neon quota: marks unreadable, alerting without dedupe",
  "openai call failed",
  "openai output failed validation",
  "ops notification failed",
  "rate limit prune failed",
  "refresh token replay revoked device session",
  "reminder slots refresh failed",
  "score_input_rejected",
  "signup attribution failed",
]);

/**
 * Refused requests counted in the daily digest: a 4xx on a route where it
 * means a player was turned away. `route` is the Hono route template.
 */
export const DIGEST_REFUSED_REQUESTS: readonly {
  label: string;
  status: number;
  route?: RegExp;
}[] = [
  { label: "score preview refused (400)", status: 400, route: /score-preview$|\/scores\/preview$/ },
  { label: "add game refused (400)", status: 400, route: /^\/v1\/games$/ },
  { label: "score post refused (400)", status: 400, route: /^\/v1\/games\/:id\/scores$/ },
  { label: "rate limited (429)", status: 429 },
  { label: "dead share or challenge link (404)", status: 404, route: /challenge-links|game-share/ },
];
