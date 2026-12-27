// Materializes which hardware each HighScore account used per UTC day, from
// the CloudWatch request log into `highscore_device_days`, for the admin
// hardware chart. Runs beside the request rollups every six hours.
//
// Each run picks up LOOKBACK_HOURS before the newest request already stored,
// so late log lines and missed runs heal themselves, and the first run on an
// empty table backfills everything since the app began reporting its model.
// Rows are upserts keyed by (account, day, platform, model): safe to repeat.

import { inArray, lt, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { highscoreDeviceDays, users } from "../db/schema.js";
import { logger } from "../lib/logger.js";
import { runLogsInsightsQuery } from "../lib/logsInsights.js";
import type { DbClient } from "../lib/sql.js";
import { utcDay } from "../lib/userActivity.js";
import { parseInsightsTimestamp } from "./requestRollups.js";

/** The UTC day HighScore iOS started sending its model (#789). */
const COLLECTION_START = new Date("2026-12-22T00:00:00Z");
const LOOKBACK_HOURS = 8;
const HOUR_MS = 3_600_000;
/** The longest dashboard range, and how long the request log is kept. */
const RETENTION_DAYS = 365;
const QUERY_TIMEOUT_MS = 11_000;
/** The most rows Logs Insights returns; reaching it means the result was cut off. */
const MAX_RESULTS = 10_000;

const DEVICE_QUERY = `filter kind = "request" and client = "highscore" and ispresent(user_id) and status >= 200 and status < 400 and not ispresent(impersonated)
| stats max(@timestamp) as last_seen by bin(1d) as day, user_id, coalesce(platform, "unknown") as plat, coalesce(device_model_id, device_model, "") as model_id, coalesce(device_model, device_model_id, "") as model
| limit ${MAX_RESULTS}`;

type DeviceDayRow = typeof highscoreDeviceDays.$inferInsert;

/** Runs the query for [start, end) and returns the raw result rows as field maps. */
type DeviceQueryRunner = (args: { start: Date; end: Date }) => Promise<Record<string, string>[]>;

const cloudWatchDeviceQuery: DeviceQueryRunner = ({ start, end }) =>
  runLogsInsightsQuery({ queryString: DEVICE_QUERY, start, end, timeoutMs: QUERY_TIMEOUT_MS });

/**
 * One row per (account, day, platform, model). A model code reported under two
 * names in a day keeps the newer one: an upsert can't touch the same row twice.
 */
export function toDeviceDayRows(results: Record<string, string>[]): DeviceDayRow[] {
  const rows = new Map<string, DeviceDayRow>();
  for (const r of results) {
    const lastSeenAt = parseInsightsTimestamp(r.last_seen ?? "");
    const userId = r.user_id;
    if (!lastSeenAt || !userId) continue;
    const row = {
      userId,
      day: utcDay(lastSeenAt),
      platform: (r.plat || "unknown").toLowerCase(),
      modelId: r.model_id ?? "",
      model: r.model ?? "",
      lastSeenAt,
    };
    const key = [row.userId, row.day, row.platform, row.modelId].join("\u0000");
    const prev = rows.get(key);
    if (!prev || prev.lastSeenAt < lastSeenAt) rows.set(key, row);
  }
  return [...rows.values()];
}

interface DeviceRollupJobResult {
  windowStart: string;
  windowEnd: string;
  rows: number;
}

export async function runDeviceRollupJob(
  args: { now?: Date; query?: DeviceQueryRunner; db?: DbClient } = {},
): Promise<DeviceRollupJobResult> {
  const now = args.now ?? new Date();
  const db = args.db ?? getDb();
  const runQuery = args.query ?? cloudWatchDeviceQuery;
  const oldest = new Date(now.getTime() - RETENTION_DAYS * 24 * HOUR_MS);

  const [newest] = await db
    .select({ at: sql<string | Date | null>`max(${highscoreDeviceDays.lastSeenAt})` })
    .from(highscoreDeviceDays);
  const start = new Date(
    Math.max(
      oldest.getTime(),
      newest?.at
        ? new Date(newest.at).getTime() - LOOKBACK_HOURS * HOUR_MS
        : COLLECTION_START.getTime(),
    ),
  );

  const results = await runQuery({ start, end: now });
  // Storing a cut-off result would move the next run's start past the gap.
  if (results.length >= MAX_RESULTS) throw new Error("device rollup query hit the result limit");
  const rows = toDeviceDayRows(results);

  const written = await db.transaction(async (tx) => {
    await tx.delete(highscoreDeviceDays).where(lt(highscoreDeviceDays.day, utcDay(oldest)));
    if (rows.length === 0) return 0;
    // The log outlives a deleted account. Locking the accounts that remain
    // keeps one from being deleted between this check and the insert.
    const existing = await tx
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, [...new Set(rows.map((r) => r.userId))]))
      .for("key share");
    const ids = new Set(existing.map((u) => u.id));
    const kept = rows.filter((r) => ids.has(r.userId));
    for (let i = 0; i < kept.length; i += 500) {
      await tx
        .insert(highscoreDeviceDays)
        .values(kept.slice(i, i + 500))
        .onConflictDoUpdate({
          target: [
            highscoreDeviceDays.userId,
            highscoreDeviceDays.day,
            highscoreDeviceDays.platform,
            highscoreDeviceDays.modelId,
          ],
          set: { model: sql`excluded.model`, lastSeenAt: sql`excluded.last_seen_at` },
          setWhere: sql`excluded.last_seen_at >= ${highscoreDeviceDays.lastSeenAt}`,
        });
    }
    return kept.length;
  });

  const result = {
    windowStart: start.toISOString(),
    windowEnd: now.toISOString(),
    rows: written,
  };
  logger.info("device rollups written", result);
  return result;
}
