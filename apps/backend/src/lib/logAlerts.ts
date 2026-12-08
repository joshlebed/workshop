// Turns a watched log line into a #highscore-alerts ping.
//
// The backend swallows many failures on purpose (a push that didn't send, a
// vendor that answered badly) and only logs them. The ones the operator wants
// to hear about are listed in `ALERT_LOG_MESSAGES`; the logger tells this
// module about every line, and a line on the list is queued here.
//
// Nothing is sent at log time: the logger is synchronous and Lambda freezes
// the container once a response is returned, so the queue is flushed with an
// awaited POST at the end of the request (app.ts) or job (jobs/runJob.ts).
//
// A message pings at most once per `COOLDOWN_MS` per Lambda container, so a
// failure that repeats on every request is one ping, not hundreds. Containers
// don't share the cooldown; a burst across several can ping once from each.

import { notifyDiscord } from "./discord.js";
import { type LogObserver, setLogObserver } from "./logger.js";
import { ALERT_LOG_MESSAGES } from "./logWatch.js";
import { withoutHidden } from "./untrustedText.js";

const COOLDOWN_MS = 30 * 60_000;
const MAX_PENDING = 5;
const MAX_DETAIL = 300;

interface PendingAlert {
  level: string;
  msg: string;
  detail: string | null;
}

const pending: PendingAlert[] = [];
const lastQueuedAt = new Map<string, number>();

function detailOf(fields: Record<string, unknown> | undefined): string | null {
  if (!fields) return null;
  const parts: string[] = [];
  const error = fields.error;
  if (error instanceof Error) parts.push(error.message);
  else if (typeof error === "string") parts.push(error);
  for (const key of ["status", "job", "reason", "model"]) {
    const value = fields[key];
    if (typeof value === "string" || typeof value === "number") parts.push(`${key} ${value}`);
  }
  if (parts.length === 0) return null;
  // Error text can quote input; it is shown as data, on one line, with
  // mentions broken, like every other user-adjacent string in a ping.
  const oneLine = withoutHidden(parts.join(" · ")).replace(/\s+/g, " ").trim().replaceAll("@", "@​");
  return oneLine.length > MAX_DETAIL ? `${oneLine.slice(0, MAX_DETAIL - 1)}…` : oneLine;
}

const observe: LogObserver = (level, msg, fields) => {
  if (!ALERT_LOG_MESSAGES.has(msg)) return;
  const now = Date.now();
  const last = lastQueuedAt.get(msg);
  if (last !== undefined && now - last < COOLDOWN_MS) return;
  if (pending.length >= MAX_PENDING) return;
  lastQueuedAt.set(msg, now);
  pending.push({ level, msg, detail: detailOf(fields) });
};

/** Start watching the log. Called once where the app and the jobs start. */
export function installLogAlerts(): void {
  setLogObserver(observe);
}

export function buildLogAlertMessage(alert: PendingAlert): string {
  const icon = alert.level === "error" ? "🚨" : "⚠️";
  const lines = [`${icon} **${alert.msg}** (${alert.level} logged)`];
  if (alert.detail) lines.push(`> ${alert.detail}`);
  lines.push(`\`./scripts/logs.sh --since 30m --filter '"${alert.msg}"'\``);
  return lines.join("\n");
}

/** Send whatever was queued. Never throws; call it before an invocation ends. */
export async function flushLogAlerts(): Promise<void> {
  while (pending.length > 0) {
    const alert = pending.shift();
    if (!alert) break;
    await notifyDiscord(buildLogAlertMessage(alert), { kind: "error_log" });
  }
}

/** Test seam: forget the queue and the cooldowns. */
export function resetLogAlertsForTesting(): void {
  pending.length = 0;
  lastQueuedAt.clear();
}
