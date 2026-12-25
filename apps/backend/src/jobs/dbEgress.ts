// `{ "job": "db-egress" }`, daily: warn before Supabase's free plan runs out of
// downloads (5 GB a month). Supabase has no alert for it, and its usage API
// needs an account-wide token, so this adds up the `db_bytes` that every request
// and job logs (db/egress.ts).
//
// It looks at the last 30 days rather than Supabase's billing month, whose
// start date we don't have. That is never much less than the billed figure.

import { inArray } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { opsAlertMarks } from "../db/schema.js";
import { notifyDiscord } from "../lib/discord.js";
import { logger } from "../lib/logger.js";
import { runLogsInsightsQuery } from "../lib/logsInsights.js";
import type { DbClient } from "../lib/sql.js";

const LIMIT_BYTES = 5_000_000_000;
/** The daily backup dumps the whole database from GitHub, so it isn't in our logs. */
const BACKUP_BYTES_PER_DAY = 10_000_000;
const DAY_MS = 86_400_000;
const WINDOW_DAYS = 30;
const PACE_DAYS = 7;

const LEVELS = ["pace", "70", "90"] as const;
type Level = (typeof LEVELS)[number];

export interface EgressUsage {
  /** The last 30 days, backups included. */
  usedBytes: number;
  /** 30 days at the rate of the last 7. */
  paceBytes: number;
}

type EgressQuery = (args: { start: Date; end: Date }) => Promise<number>;

const loggedBytes: EgressQuery = async ({ start, end }) => {
  const [row] = await runLogsInsightsQuery({
    queryString: "filter ispresent(db_bytes) | stats sum(db_bytes) as bytes",
    start,
    end,
    timeoutMs: 11_000,
  });
  const bytes = Number(row?.bytes ?? 0);
  if (!Number.isFinite(bytes)) throw new Error("db egress: unreadable total");
  return bytes;
};

export function evaluateEgress({ usedBytes, paceBytes }: EgressUsage): Level | null {
  if (usedBytes >= LIMIT_BYTES * 0.9) return "90";
  if (usedBytes >= LIMIT_BYTES * 0.7) return "70";
  return paceBytes >= LIMIT_BYTES ? "pace" : null;
}

const gb = (bytes: number) => `${(bytes / 1_000_000_000).toFixed(1)} GB`;

function buildEgressMessage(level: Level, { usedBytes, paceBytes }: EgressUsage): string {
  return [
    `${level === "90" ? "🔴" : "🟠"} **Database downloads: ${gb(usedBytes)} in the last 30 days**, on pace for ${gb(paceBytes)}. Supabase's free plan allows ${gb(LIMIT_BYTES)} a month.`,
    "What to do: docs/database-runbook.md → Downloads",
  ].join("\n");
}

interface Deps {
  now?: Date;
  db?: DbClient;
  query?: EgressQuery;
  notify?: (content: string) => Promise<boolean>;
}

export async function runDbEgressJob(
  deps: Deps = {},
): Promise<EgressUsage & { level: Level | null; alerted: boolean }> {
  const now = deps.now ?? new Date();
  const query = deps.query ?? loggedBytes;
  const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const [month, week] = await Promise.all([
    query({ start: daysAgo(WINDOW_DAYS), end: now }),
    query({ start: daysAgo(PACE_DAYS), end: now }),
  ]);
  const usage: EgressUsage = {
    usedBytes: month + WINDOW_DAYS * BACKUP_BYTES_PER_DAY,
    paceBytes: WINDOW_DAYS * (week / PACE_DAYS + BACKUP_BYTES_PER_DAY),
  };
  const level = evaluateEgress(usage);
  logger.info("db egress checked", {
    used_bytes: usage.usedBytes,
    pace_bytes: Math.round(usage.paceBytes),
    level,
  });
  if (!level) return { ...usage, level, alerted: false };

  // Once per level per calendar month; reaching 90% silences a later 70%.
  const db = deps.db ?? getDb();
  const key = (l: Level) => `db-egress:${now.toISOString().slice(0, 7)}:${l}`;
  const marks = await db
    .select({ key: opsAlertMarks.key })
    .from(opsAlertMarks)
    .where(inArray(opsAlertMarks.key, LEVELS.slice(LEVELS.indexOf(level)).map(key)));
  if (marks.length > 0) return { ...usage, level, alerted: false };

  const notify =
    deps.notify ??
    ((content: string) => notifyDiscord(content, { kind: "db_egress", withClient: false }));
  // An undelivered alert fails the job, leaves no mark, and goes out tomorrow.
  if (!(await notify(buildEgressMessage(level, usage)))) {
    throw new Error("db egress: alert not delivered");
  }
  await db
    .insert(opsAlertMarks)
    .values({ key: key(level) })
    .onConflictDoNothing();
  return { ...usage, level, alerted: true };
}
