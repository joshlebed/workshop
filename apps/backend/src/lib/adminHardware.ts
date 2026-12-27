// The hardware chart on the HighScore admin dashboard: distinct accounts per
// iPhone and iPad model, from `highscore_device_days` (jobs/deviceRollups.ts).
// Reads the database only, never the request log, and returns counts only.

import type { AdminAnalyticsHardware } from "@workshop/shared";
import { ADMIN_ANALYTICS_PLATFORMS, type AdminAnalyticsPlatform } from "@workshop/shared/constants";
import { gte, sql } from "drizzle-orm";
import type { getDb } from "../db/client.js";
import { highscoreDeviceDays } from "../db/schema.js";

type Db = ReturnType<typeof getDb>;

/** One account's newest request on one platform and model within the range. */
export interface DeviceUse {
  userId: string;
  platform: string;
  /** Apple's hardware code; empty when the request named no model. */
  modelId: string;
  model: string;
  /** Epoch milliseconds. */
  lastSeen: number;
}

/** A raw code (`iPhone19,2`): what an app version that doesn't know the name sends. */
const isCode = (model: string) => /^i[A-Za-z]+\d+,\d+$/.test(model);

export function hardwareDistribution(
  uses: DeviceUse[],
): Pick<AdminAnalyticsHardware, "accounts" | "reported" | "multiModel" | "models" | "unreported"> {
  // One name per code: a real name over the bare code, then the newest.
  const names = new Map<string, { model: string; lastSeen: number }>();
  for (const use of uses) {
    if (!use.modelId) continue;
    const prev = names.get(use.modelId);
    const better =
      !prev ||
      (isCode(prev.model) === isCode(use.model)
        ? use.lastSeen > prev.lastSeen
        : isCode(prev.model));
    if (better) names.set(use.modelId, { model: use.model, lastSeen: use.lastSeen });
  }

  const platforms = new Map<string, Set<string>>();
  const perAccount = new Map<string, { labels: Set<string>; latest: string; lastSeen: number }>();
  for (const use of uses) {
    const seen = platforms.get(use.userId);
    if (seen) seen.add(use.platform);
    else platforms.set(use.userId, new Set([use.platform]));

    // Codes that share a name (Wi-Fi and cellular iPads) are one model here.
    const label = names.get(use.modelId)?.model || use.modelId;
    if (!label) continue;
    const account = perAccount.get(use.userId);
    if (!account) {
      perAccount.set(use.userId, {
        labels: new Set([label]),
        latest: label,
        lastSeen: use.lastSeen,
      });
      continue;
    }
    account.labels.add(label);
    if (use.lastSeen > account.lastSeen) {
      account.latest = label;
      account.lastSeen = use.lastSeen;
    }
  }

  const models = new Map<string, { accounts: number; latestAccounts: number }>();
  for (const { labels, latest } of perAccount.values()) {
    for (const label of labels) {
      const row = models.get(label) ?? { accounts: 0, latestAccounts: 0 };
      row.accounts += 1;
      if (label === latest) row.latestAccounts += 1;
      models.set(label, row);
    }
  }

  const unreported = new Map<AdminAnalyticsPlatform, number>();
  for (const [userId, seen] of platforms) {
    if (perAccount.has(userId)) continue;
    // Any iOS use means a phone we couldn't name; web counts only when alone.
    const platform = seen.has("ios") ? "ios" : seen.size === 1 && seen.has("web") ? "web" : "other";
    unreported.set(platform, (unreported.get(platform) ?? 0) + 1);
  }

  return {
    accounts: platforms.size,
    reported: perAccount.size,
    multiModel: [...perAccount.values()].filter((a) => a.labels.size > 1).length,
    models: [...models]
      .map(([label, counts]) => ({ label, ...counts }))
      .sort((a, b) => b.accounts - a.accounts || a.label.localeCompare(b.label, "en")),
    unreported: ADMIN_ANALYTICS_PLATFORMS.flatMap((platform) => {
      const accounts = unreported.get(platform);
      return accounts ? [{ platform, accounts }] : [];
    }),
  };
}

/** Null until the rollup has stored anything in the range. */
export async function loadHardware(
  db: Db,
  firstDay: string,
): Promise<AdminAnalyticsHardware | null> {
  const t = highscoreDeviceDays;
  // Folded in SQL to one row per account, platform and model, however long
  // the range is.
  const [rows, [coverage]] = await Promise.all([
    db
      .select({
        userId: t.userId,
        platform: t.platform,
        modelId: t.modelId,
        model: sql<string>`(array_agg(${t.model} order by ${t.lastSeenAt} desc))[1]`,
        lastSeen: sql<string>`max(${t.lastSeenAt})`,
      })
      .from(t)
      .where(gte(t.day, firstDay))
      .groupBy(t.userId, t.platform, t.modelId),
    db.select({ since: sql<string | null>`min(${t.day})::text` }).from(t),
  ]);
  if (rows.length === 0) return null;
  const uses = rows.map((r) => ({ ...r, lastSeen: new Date(r.lastSeen).getTime() }));
  const since = coverage?.since;
  return {
    label: "iPhone and iPad models",
    description:
      "Signed-in accounts with a successful request in the range, from the request log. Opening the app counts; admin impersonation doesn't. An account that used the app and the web counts under its device. Updated every six hours.",
    since: since && since > firstDay ? since : firstDay,
    through: new Date(Math.max(...uses.map((u) => u.lastSeen))).toISOString(),
    ...hardwareDistribution(uses),
  };
}
