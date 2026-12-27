// Numbers behind the per-app admin dashboards (`GET /v1/admin/analytics`).
//
// Everything is aggregated in JS from small day-grained result sets: the
// tables involved (`game_score_credits`, `items`, `lists`, `friendships`, …) are
// tiny at this product's scale, and keeping the arithmetic here means the
// same code runs against Postgres in prod and PGlite in tests.
//
// "Active" means the user took an action that day (see `actionRows`), not
// that the app made a request — a background refresh is not activity, and a
// user is one user however many platforms they used.
//
// Windows longer than ADMIN_ANALYTICS_WEEKLY_BUCKET_ABOVE days are rolled up
// into 7-day buckets (the last bucket ends today). Distinct-user series stay
// distinct within a bucket (weekly active users, not a sum of dailies); the
// rolling MAU is the value on the bucket's last day; plain counts are summed.

import type {
  AdminAnalyticsBreakdown,
  AdminAnalyticsPoint,
  AdminAnalyticsRange,
  AdminAnalyticsResponse,
  AdminAnalyticsSegment,
  AdminAnalyticsSeries,
  AdminAnalyticsStat,
  AdminAnalyticsVersionSegment,
} from "@workshop/shared";
import {
  ADMIN_ANALYTICS_PLATFORMS,
  ADMIN_ANALYTICS_WEEKLY_BUCKET_ABOVE,
  type AdminAnalyticsBucket,
  type AdminAnalyticsPlatform,
  type WorkshopClient,
} from "@workshop/shared/constants";
import { and, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import {
  activityEvents,
  challengeLinks,
  feedback,
  friendships,
  gameNudges,
  gameScoreComments,
  gameScoreCredits,
  gameScoreReactions,
  items,
  lists,
  playerMessages,
  requestRollups,
  scoreInvites,
  userActivityDays,
  userGames,
} from "../db/schema.js";
import {
  buildActivationCohorts,
  loadActivationInputs,
  loadPushFunnel,
  pushGrantedByDay,
} from "./adminActivation.js";
import { loadHardware } from "./adminHardware.js";
import { utcDay } from "./userActivity.js";

const WAU_WINDOW = 7;
const MAU_WINDOW = 30;
const DAY_MS = 86_400_000;

type Db = ReturnType<typeof getDb>;

/** A run of consecutive UTC days charted as one bar; `start` labels it. */
export interface Bucket {
  start: string;
  days: string[];
}

function addDays(day: string, delta: number): string {
  return utcDay(new Date(Date.parse(`${day}T00:00:00Z`) + delta * DAY_MS));
}

/** Every UTC day from `start` to `end` inclusive. */
function dayRange(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Split `days` into buckets of `size`, aligned so the last bucket ends on the last day. */
function bucketDays(days: string[], size: number): Bucket[] {
  const out: Bucket[] = [];
  for (let end = days.length; end > 0; end -= size) {
    const slice = days.slice(Math.max(0, end - size), end);
    const start = slice[0];
    if (start) out.unshift({ start, days: slice });
  }
  return out;
}

/** Sum a per-day count over each bucket. */
function sumSeries(buckets: Bucket[], byDay: Map<string, number>): AdminAnalyticsPoint[] {
  return buckets.map((b) => ({
    day: b.start,
    value: b.days.reduce((acc, d) => acc + (byDay.get(d) ?? 0), 0),
  }));
}

/** Count users seen on any day of each bucket (distinct within the bucket). */
function distinctSeries(
  buckets: Bucket[],
  usersByDay: Map<string, Set<string>>,
): AdminAnalyticsPoint[] {
  return buckets.map((b) => ({ day: b.start, value: distinctOver(b.days, usersByDay) }));
}

function distinctOver(days: string[], usersByDay: Map<string, Set<string>>): number {
  if (days.length === 1) return usersByDay.get(days[0] ?? "")?.size ?? 0;
  const seen = new Set<string>();
  for (const d of days) for (const u of usersByDay.get(d) ?? []) seen.add(u);
  return seen.size;
}

function countByDay(rows: { day: string; count: number | string }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of rows) out.set(row.day, Number(row.count));
  return out;
}

function usersByDayOf(rows: { userId: string; day: string }[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const row of rows) {
    let set = out.get(row.day);
    if (!set) {
      set = new Set();
      out.set(row.day, set);
    }
    set.add(row.userId);
  }
  return out;
}

const PLATFORM_LABELS: Record<AdminAnalyticsPlatform, string> = {
  ios: "iOS app",
  web: "Web",
  other: "Other / unknown",
};

/** Fold the raw `X-Workshop-Platform` value onto the fixed chart segments. */
function platformSegment(raw: string | null | undefined): AdminAnalyticsPlatform {
  const p = raw?.toLowerCase();
  if (p === "ios") return "ios";
  if (p === "web") return "web";
  return "other";
}

/** Partition rows by platform segment (fixed order), dropping empty segments. */
function byPlatform<T extends { platform: string | null }>(rows: T[]) {
  const groups = new Map<AdminAnalyticsPlatform, T[]>();
  for (const row of rows) {
    const seg = platformSegment(row.platform);
    const list = groups.get(seg);
    if (list) list.push(row);
    else groups.set(seg, [row]);
  }
  return ADMIN_ANALYTICS_PLATFORMS.flatMap((seg) => {
    const list = groups.get(seg);
    return list ? [{ seg, label: PLATFORM_LABELS[seg], rows: list }] : [];
  });
}

function stackOf(
  groups: { seg: AdminAnalyticsPlatform; label: string; points: AdminAnalyticsPoint[] }[],
): AdminAnalyticsSegment[] {
  return groups.map((g) => ({ key: g.seg, label: g.label, points: g.points }));
}

/** `(timestamp AT TIME ZONE 'UTC')::date` rendered as text, so it groups and compares as `YYYY-MM-DD`. */
function utcDayOf(column: unknown) {
  return sql<string>`to_char((${column} AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD')`;
}

export interface ActivityRow {
  userId: string;
  day: string;
  platform: string;
  appVersion: string;
}

/** A (user, UTC day) pair: the user did something that counts on that day. */
interface ActionRow {
  userId: string;
  day: string;
}

/**
 * Every (user, day) on which the user *did something* in this app — the
 * definition of "active" for every active-user number on the dashboard.
 * Merely opening the app (any request, a background refresh, a poll) is not
 * an action; `user_activity_days` records that and is only used for the
 * version-adoption chart.
 *
 * HighScore: posted a score, added a game, reacted to a score, poked a
 * friend, sent or answered a score invite, sent feedback or answered the team, minted a challenge link, or made a friend. Workshop: added an item, created a list, any activity-feed event
 * (edits, checks, joins, …), or made a friend. Friendships are app-agnostic
 * (both apps have the surface and the row carries no client), so a new
 * friendship counts both users as active in both apps that day.
 *
 * All time: MAU needs a 30-day lookback and "new" / "ever" need the whole
 * history. The tables are small at this scale.
 */
async function actionRows(db: Db, client: WorkshopClient): Promise<ActionRow[]> {
  const out: ActionRow[] = [];
  const push = (rows: ActionRow[]) => {
    for (const r of rows) out.push(r);
  };

  const friendRows = await db
    .select({
      userLow: friendships.userLow,
      userHigh: friendships.userHigh,
      day: utcDayOf(friendships.createdAt),
    })
    .from(friendships);
  for (const r of friendRows) {
    out.push({ userId: r.userLow, day: r.day }, { userId: r.userHigh, day: r.day });
  }

  if (client === "highscore") {
    push(
      await db
        .select({ userId: scoreInvites.senderId, day: utcDayOf(scoreInvites.createdAt) })
        .from(scoreInvites)
        .groupBy(scoreInvites.senderId, utcDayOf(scoreInvites.createdAt)),
    );
    push(
      await db
        .select({ userId: scoreInvites.recipientId, day: utcDayOf(scoreInvites.answeredAt) })
        .from(scoreInvites)
        .where(isNotNull(scoreInvites.answeredAt))
        .groupBy(scoreInvites.recipientId, utcDayOf(scoreInvites.answeredAt)),
    );
    push(
      await db
        .select({ userId: gameScoreCredits.userId, day: utcDayOf(gameScoreCredits.createdAt) })
        .from(gameScoreCredits)
        .groupBy(gameScoreCredits.userId, utcDayOf(gameScoreCredits.createdAt)),
    );
    push(
      await db
        .select({ userId: userGames.userId, day: utcDayOf(userGames.addedAt) })
        .from(userGames)
        .groupBy(userGames.userId, utcDayOf(userGames.addedAt)),
    );
    push(
      await db
        .select({
          userId: gameScoreReactions.reactorUserId,
          day: utcDayOf(gameScoreReactions.createdAt),
        })
        .from(gameScoreReactions)
        .groupBy(gameScoreReactions.reactorUserId, utcDayOf(gameScoreReactions.createdAt)),
    );
    push(
      await db
        .select({ userId: gameScoreComments.authorId, day: utcDayOf(gameScoreComments.createdAt) })
        .from(gameScoreComments)
        .groupBy(gameScoreComments.authorId, utcDayOf(gameScoreComments.createdAt)),
    );
    push(
      await db
        .select({ userId: gameNudges.senderId, day: utcDayOf(gameNudges.createdAt) })
        .from(gameNudges)
        .groupBy(gameNudges.senderId, utcDayOf(gameNudges.createdAt)),
    );
    push(
      await db
        .select({ userId: feedback.userId, day: utcDayOf(feedback.createdAt) })
        .from(feedback)
        .where(eq(feedback.client, "highscore"))
        .groupBy(feedback.userId, utcDayOf(feedback.createdAt)),
    );
    // A player answering the team (HighScore only: nothing else writes them).
    push(
      await db
        .select({ userId: playerMessages.userId, day: utcDayOf(playerMessages.createdAt) })
        .from(playerMessages)
        .where(eq(playerMessages.fromAdmin, false))
        .groupBy(playerMessages.userId, utcDayOf(playerMessages.createdAt)),
    );
    push(
      await db
        .select({ userId: challengeLinks.challengerId, day: utcDayOf(challengeLinks.createdAt) })
        .from(challengeLinks)
        .groupBy(challengeLinks.challengerId, utcDayOf(challengeLinks.createdAt)),
    );
  } else {
    push(
      await db
        .select({ userId: items.addedBy, day: utcDayOf(items.createdAt) })
        .from(items)
        .groupBy(items.addedBy, utcDayOf(items.createdAt)),
    );
    push(
      await db
        .select({ userId: lists.ownerId, day: utcDayOf(lists.createdAt) })
        .from(lists)
        .groupBy(lists.ownerId, utcDayOf(lists.createdAt)),
    );
    push(
      await db
        .select({ userId: activityEvents.actorId, day: utcDayOf(activityEvents.createdAt) })
        .from(activityEvents)
        .groupBy(activityEvents.actorId, utcDayOf(activityEvents.createdAt)),
    );
  }
  return out;
}

/**
 * Version order for the adoption chart: dotted-numeric (`1.10.0` > `1.9.2`).
 * Anything else (a build hash, `unknown`) sorts below every numeric version
 * and alphabetically (by code unit) among itself, so the order never depends
 * on the data.
 */
function compareVersions(a: string, b: string): number {
  const parse = (v: string) => (/^\d+(\.\d+)*$/.test(v) ? v.split(".").map(Number) : null);
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return pa ? 1 : pb ? -1 : a < b ? -1 : a > b ? 1 : 0;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Bands the adoption chart draws before folding the rest into "Other versions". */
const MAX_VERSION_SEGMENTS = 11;

/**
 * One band per (platform, version), aligned with `buckets`, in a fixed stack
 * order: iOS versions oldest to newest, then web versions the same way, then
 * unknown, so newer versions sit on top of the ones they replace and the
 * legend reads the same on every load. The smallest bands past
 * `MAX_VERSION_SEGMENTS` fold into one "Other versions" band.
 */
export function versionAdoptionSegments(
  buckets: Bucket[],
  rows: ActivityRow[],
): AdminAnalyticsVersionSegment[] {
  const bucketOfDay = new Map<string, number>();
  buckets.forEach((b, i) => {
    for (const d of b.days) bucketOfDay.set(d, i);
  });
  // (bucket, user, platform) -> highest version seen.
  const latest = new Map<
    string,
    { bucket: number; platform: AdminAnalyticsPlatform; version: string }
  >();
  for (const row of rows) {
    const bucket = bucketOfDay.get(row.day);
    if (bucket === undefined) continue;
    const platform = platformSegment(row.platform);
    const key = `${bucket}\u0000${row.userId}\u0000${platform}`;
    const prev = latest.get(key);
    if (!prev || compareVersions(row.appVersion, prev.version) > 0) {
      latest.set(key, { bucket, platform, version: row.appVersion });
    }
  }
  const bands = new Map<
    string,
    { platform: AdminAnalyticsPlatform; version: string; counts: number[]; total: number }
  >();
  for (const entry of latest.values()) {
    const key = `${entry.platform}:${entry.version}`;
    let band = bands.get(key);
    if (!band) {
      band = {
        platform: entry.platform,
        version: entry.version,
        counts: buckets.map(() => 0),
        total: 0,
      };
      bands.set(key, band);
    }
    band.counts[entry.bucket] = (band.counts[entry.bucket] ?? 0) + 1;
    band.total += 1;
  }
  // Keep what is in use now: rank by users over the last 7 buckets, then by
  // the whole window. Ranking by the window alone folded a release from this
  // week under versions that had been around for a month.
  const recent = (counts: number[]) => counts.slice(-7).reduce((acc, v) => acc + v, 0);
  const ranked = [...bands.entries()].sort(
    (a, b) =>
      recent(b[1].counts) - recent(a[1].counts) ||
      b[1].total - a[1].total ||
      a[0].localeCompare(b[0]),
  );
  const kept = ranked.slice(0, MAX_VERSION_SEGMENTS);
  const folded = ranked.slice(MAX_VERSION_SEGMENTS);
  const points = (counts: number[]) =>
    buckets.map((b, i) => ({ day: b.start, value: counts[i] ?? 0 }));
  const out: AdminAnalyticsVersionSegment[] = kept
    .sort(
      (a, b) =>
        ADMIN_ANALYTICS_PLATFORMS.indexOf(a[1].platform) -
          ADMIN_ANALYTICS_PLATFORMS.indexOf(b[1].platform) ||
        compareVersions(a[1].version, b[1].version),
    )
    .map(([key, band]) => ({
      key,
      // Requests from before the app sent its platform and version headers.
      label:
        band.platform === "other" && band.version === "unknown"
          ? "Unknown version"
          : `${PLATFORM_LABELS[band.platform]} · ${band.version}`,
      platform: band.platform,
      points: points(band.counts),
    }));
  if (folded.length > 0) {
    out.push({
      key: "other-versions",
      label: "Other versions",
      platform: "other",
      points: points(
        buckets.map((_, i) => folded.reduce((acc, [, b]) => acc + (b.counts[i] ?? 0), 0)),
      ),
    });
  }
  return out;
}

/**
 * Active-user series for one client: users who took an action per bucket,
 * rolling 7- and 30-day actives (end-of-bucket snapshot), and first-seen (new)
 * users — all from `actionRows`, each user counted once per day no matter
 * how many actions or platforms. The version-adoption chart is the one
 * number still read from `user_activity_days` (it is the only place the app
 * version is recorded).
 */
async function activeUserSeries(
  db: Db,
  client: WorkshopClient,
  buckets: Bucket[],
  bucket: AdminAnalyticsBucket,
) {
  const days = buckets.flatMap((b) => b.days);
  const first = days[0] ?? utcDay(new Date());
  const last = days[days.length - 1] ?? first;

  const actions = await actionRows(db, client);
  const usersByDay = usersByDayOf(actions);

  const active = distinctSeries(buckets, usersByDay);
  const rolling = (windowDays: number) =>
    buckets.map((b) => {
      const end = b.days.at(-1) ?? b.start;
      return {
        day: b.start,
        value: distinctOver(dayRange(addDays(end, 1 - windowDays), end), usersByDay),
      };
    });
  // Weekly buckets already count distinct users for the week ending today.
  const wau = bucket === "week" ? active : rolling(WAU_WINDOW);
  const mau = rolling(MAU_WINDOW);

  // "New" = first day this user ever took an action in this app, computed
  // over the whole history so returning users never re-count.
  const firstDayByUser = new Map<string, string>();
  const lastDayByUser = new Map<string, string>();
  for (const row of actions) {
    const prev = firstDayByUser.get(row.userId);
    if (!prev || row.day < prev) firstDayByUser.set(row.userId, row.day);
    const latest = lastDayByUser.get(row.userId);
    if (!latest || row.day > latest) lastDayByUser.set(row.userId, row.day);
  }
  const newByDay = new Map<string, number>();
  for (const day of firstDayByUser.values()) newByDay.set(day, (newByDay.get(day) ?? 0) + 1);

  // Version adoption: distinct users per (platform, version) per bucket. A
  // user is counted once per platform per bucket, on the highest version they
  // were seen on, so an update moves them between bands instead of counting
  // them in both.
  const rows: ActivityRow[] = await db
    .select({
      userId: userActivityDays.userId,
      day: sql<string>`${userActivityDays.day}::text`,
      platform: userActivityDays.platform,
      appVersion: userActivityDays.appVersion,
    })
    .from(userActivityDays)
    .where(and(eq(userActivityDays.client, client), gte(userActivityDays.day, first)));
  const versions = versionAdoptionSegments(buckets, rows);

  return {
    active,
    versions,
    wau,
    mau,
    newUsers: sumSeries(buckets, newByDay),
    activeToday: usersByDay.get(last)?.size ?? 0,
    active7: wau.at(-1)?.value ?? 0,
    active30: mau.at(-1)?.value ?? 0,
    totalUsers: firstDayByUser.size,
    lastDayByUser,
  };
}

async function highscoreSeries(db: Db, buckets: Bucket[]) {
  const first = buckets[0]?.start ?? utcDay(new Date());
  const sinceTs = new Date(`${first}T00:00:00Z`);
  const createdDay = utcDayOf(gameScoreCredits.createdAt);
  // (day, user) pairs rather than per-day counts so a weekly bucket can count
  // distinct scorers across the week.
  const rows = await db
    .select({
      day: createdDay,
      userId: gameScoreCredits.userId,
      platform: gameScoreCredits.platform,
      scores: sql<number>`count(*)`,
    })
    .from(gameScoreCredits)
    .where(gte(gameScoreCredits.createdAt, sinceTs))
    .groupBy(createdDay, gameScoreCredits.userId, gameScoreCredits.platform);
  const scoreCounts = (list: typeof rows) => {
    const byDay = new Map<string, number>();
    for (const r of list) byDay.set(r.day, (byDay.get(r.day) ?? 0) + Number(r.scores));
    return sumSeries(buckets, byDay);
  };
  return {
    scores: scoreCounts(rows),
    scoresStack: stackOf(
      byPlatform(rows).map((g) => ({ seg: g.seg, label: g.label, points: scoreCounts(g.rows) })),
    ),
    scorers: distinctSeries(buckets, usersByDayOf(rows)),
  };
}

async function workshopSeries(db: Db, buckets: Bucket[]) {
  const first = buckets[0]?.start ?? utcDay(new Date());
  const sinceTs = new Date(`${first}T00:00:00Z`);
  const itemDay = utcDayOf(items.createdAt);
  const itemRows = await db
    .select({ day: itemDay, platform: items.platform, count: sql<number>`count(*)` })
    .from(items)
    .where(and(gte(items.createdAt, sinceTs), isNull(items.archivedAt)))
    .groupBy(itemDay, items.platform);
  const itemCounts = (list: typeof itemRows) => {
    const byDay = new Map<string, number>();
    for (const r of list) byDay.set(r.day, (byDay.get(r.day) ?? 0) + Number(r.count));
    return sumSeries(buckets, byDay);
  };
  const listDay = utcDayOf(lists.createdAt);
  const listRows = await db
    .select({ day: listDay, count: sql<number>`count(*)` })
    .from(lists)
    .where(and(gte(lists.createdAt, sinceTs), isNull(lists.archivedAt)))
    .groupBy(listDay);
  return {
    items: itemCounts(itemRows),
    itemsStack: stackOf(
      byPlatform(itemRows).map((g) => ({ seg: g.seg, label: g.label, points: itemCounts(g.rows) })),
    ),
    lists: sumSeries(buckets, countByDay(listRows)),
  };
}

const CLIENT_LABELS: Record<string, string> = {
  workshop: "Workshop",
  highscore: "HighScore",
  unknown: "(no header)",
};
const SHORT_PLATFORM: Record<AdminAnalyticsPlatform, string> = {
  ios: "iOS",
  web: "web",
  other: "other",
};

/**
 * Request traffic from `request_rollups` — a backend-wide fact (both apps
 * share one API), so it is not filtered by client; the client split is a
 * breakdown instead.
 */
async function requestSeries(db: Db, buckets: Bucket[], last: string) {
  const first = buckets[0]?.start ?? utcDay(new Date());
  const sinceTs = new Date(`${first}T00:00:00Z`);
  const last24 = new Date(Date.parse(`${last}T00:00:00Z`) + DAY_MS - 24 * 3_600_000);
  const sevenDays = new Date(Date.parse(`${last}T00:00:00Z`) - 6 * DAY_MS);
  const day = sql<string>`to_char((${requestRollups.hour} AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD')`;
  const requests = sql<number>`sum(${requestRollups.requests})::int`;
  // Summed in SQL. The table has a row per hour x client x platform x version
  // x route, and reading them all to add up here was ~640 KB out of the
  // database for one dashboard load.
  const [rows, [recent], week, [through]] = await Promise.all([
    db
      .select({ day, platform: requestRollups.platform, requests })
      .from(requestRollups)
      .where(gte(requestRollups.hour, sinceTs))
      .groupBy(day, requestRollups.platform),
    db
      .select({ requests, errors: sql<number>`sum(${requestRollups.errors})::int` })
      .from(requestRollups)
      .where(gte(requestRollups.hour, last24)),
    db
      .select({
        client: requestRollups.client,
        platform: requestRollups.platform,
        appVersion: requestRollups.appVersion,
        method: requestRollups.method,
        route: requestRollups.route,
        requests,
      })
      .from(requestRollups)
      .where(gte(requestRollups.hour, sevenDays))
      .groupBy(
        requestRollups.client,
        requestRollups.platform,
        requestRollups.appVersion,
        requestRollups.method,
        requestRollups.route,
      ),
    db.select({ max: sql<string | null>`max(${requestRollups.hour})` }).from(requestRollups),
  ]);
  const counts = (list: typeof rows) => {
    const byDay = new Map<string, number>();
    for (const r of list) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.requests);
    return sumSeries(buckets, byDay);
  };
  const tally = <K extends string>(keyOf: (r: (typeof week)[number]) => K) => {
    const out = new Map<K, number>();
    for (const r of week) out.set(keyOf(r), (out.get(keyOf(r)) ?? 0) + r.requests);
    return out;
  };

  const versionLabel = (r: (typeof week)[number]) =>
    `${CLIENT_LABELS[r.client] ?? r.client} · ${SHORT_PLATFORM[platformSegment(r.platform)]} · ${r.appVersion}`;
  const byClientVersion = tally(versionLabel);
  const platformOfLabel = new Map<string, AdminAnalyticsPlatform>();
  for (const r of week) platformOfLabel.set(versionLabel(r), platformSegment(r.platform));
  const byRoute = tally((r) => `${r.method} ${r.route}`);
  const topN = (m: Map<string, number>, n: number) =>
    [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);

  return {
    requests: counts(rows),
    requestsStack: stackOf(
      byPlatform(rows).map((g) => ({ seg: g.seg, label: g.label, points: counts(g.rows) })),
    ),
    requests24h: recent?.requests ?? 0,
    errors24h: recent?.errors ?? 0,
    versions: topN(byClientVersion, 12).map(([label, value]) => ({
      label,
      value,
      platform: platformOfLabel.get(label) ?? ("other" as const),
    })),
    routes: topN(byRoute, 10).map(([label, value]) => ({ label, value })),
    through: through?.max ? new Date(through.max).toISOString() : null,
  };
}

/** Sum of the last `lastDays` days of a daily count map. */
function sumLast(
  byDayPoints: AdminAnalyticsPoint[],
  lastDays: number,
  bucket: AdminAnalyticsBucket,
) {
  // Weekly buckets: the last bucket is the last 7 days by construction.
  const n = bucket === "week" ? Math.ceil(lastDays / 7) : lastDays;
  return byDayPoints.slice(-n).reduce((acc, p) => acc + p.value, 0);
}

function bucketFor(rangeDays: number): AdminAnalyticsBucket {
  return rangeDays > ADMIN_ANALYTICS_WEEKLY_BUCKET_ABOVE ? "week" : "day";
}

export async function buildAdminAnalytics(
  client: WorkshopClient,
  rangeDays: AdminAnalyticsRange,
  now = new Date(),
): Promise<AdminAnalyticsResponse> {
  const db = getDb();
  const today = utcDay(now);
  const days = dayRange(addDays(today, -(rangeDays - 1)), today);
  const bucket = bucketFor(rangeDays);
  const buckets = bucketDays(days, bucket === "week" ? 7 : 1);
  const per = bucket === "week" ? "week" : "day";
  const active = await activeUserSeries(db, client, buckets, bucket);

  const actionsNoun =
    client === "highscore"
      ? "posted a score, added a game, reacted, poked, sent or answered feedback, shared a challenge link, or made a friend"
      : "added an item, created a list, edited a list, or made a friend";
  const stats: AdminAnalyticsStat[] = [
    { key: "active_today", label: "Active today", value: active.activeToday },
    { key: "active_7d", label: "Active last 7 days", value: active.active7 },
    { key: "active_30d", label: "Active last 30 days", value: active.active30 },
    { key: "users_total", label: "Users ever active", value: active.totalUsers },
  ];
  const series: AdminAnalyticsSeries[] = [
    {
      key: "dau",
      label: bucket === "week" ? "Weekly active users" : "Daily active users",
      description: `Users who ${actionsNoun} ${
        bucket === "week" ? "that week" : "that UTC day"
      }. Opening the app doesn't count.`,
      points: active.active,
    },
  ];
  if (bucket === "day") {
    series.push({
      key: "wau",
      label: "Weekly active users",
      description:
        "Distinct users who took an action in the 7 days ending on each UTC day (rolling).",
      points: active.wau,
    });
  }
  series.push({
    key: "mau",
    label: "Monthly active users",
    description: `Distinct users who took an action in the 30 days ending on each ${per} (rolling).`,
    points: active.mau,
  });

  let activation: AdminAnalyticsResponse["activation"];
  let pushFunnel: AdminAnalyticsResponse["pushFunnel"];
  let hardware: AdminAnalyticsResponse["hardware"];
  if (client === "highscore") {
    const hs = await highscoreSeries(db, buckets);
    const inputs = await loadActivationInputs(db, now);
    activation = buildActivationCohorts(
      inputs.members,
      inputs.milestones,
      active.lastDayByUser,
      now,
    );
    const rangeStart = new Date(`${days[0] ?? today}T00:00:00Z`);
    pushFunnel = await loadPushFunnel(db, rangeStart);
    hardware = await loadHardware(db, days[0] ?? today);
    const granted = usersByDayOf(await pushGrantedByDay(db, rangeStart));
    stats.push({
      key: "scores_7d",
      label: "Scores posted, last 7 days",
      value: sumLast(hs.scores, 7, bucket),
    });
    series.push(
      {
        key: "scores",
        label: `Scores posted per ${per}`,
        description: "First posts only; editing a score doesn't count again.",
        points: hs.scores,
        stack: hs.scoresStack,
        stackMode: "sum",
      },
      {
        key: "scorers",
        label: "Users posting a score",
        description: "",
        points: hs.scorers,
      },
      {
        key: "push_os_granted",
        label: `Push permission granted per ${per}`,
        description: "Users who tapped Allow on the iOS dialog, from any trigger.",
        points: distinctSeries(buckets, granted),
      },
    );
  } else {
    const ws = await workshopSeries(db, buckets);
    stats.push({
      key: "items_7d",
      label: "Items added, last 7 days",
      value: sumLast(ws.items, 7, bucket),
    });
    series.push(
      {
        key: "items",
        label: `Items added per ${per}`,
        description: "Deleted items excluded.",
        points: ws.items,
        stack: ws.itemsStack,
        stackMode: "sum",
      },
      {
        key: "lists",
        label: `Lists created per ${per}`,
        description: "Deleted lists excluded.",
        points: ws.lists,
      },
    );
  }

  series.push({
    key: "new_users",
    label: `New users per ${per}`,
    description: "Counted on their first action in this app, not at signup.",
    points: active.newUsers,
  });

  const req = await requestSeries(db, buckets, days[days.length - 1] ?? today);
  stats.push(
    { key: "requests_24h", label: "API requests, last 24h", value: req.requests24h },
    { key: "errors_24h", label: "5xx responses, last 24h", value: req.errors24h },
  );
  series.push({
    key: "requests",
    label: `API requests per ${per}`,
    description: "All apps and bots, not only this one.",
    points: req.requests,
    stack: req.requestsStack,
    stackMode: "sum",
  });

  const breakdowns: AdminAnalyticsBreakdown[] = [
    {
      key: "request_versions",
      label: "API requests by app and version, last 7 days",
      description: "'(no header)' = bots, scripts and old installs.",
      rows: req.versions,
    },
    {
      key: "routes",
      label: "Top routes, last 7 days",
      description: "Both apps combined.",
      rows: req.routes,
    },
  ];

  return {
    client,
    rangeDays,
    bucket,
    generatedAt: now.toISOString(),
    stats,
    series,
    breakdowns,
    versionAdoption: {
      label: `Versions in use per ${per}`,
      description:
        "Users per platform and version, from any request (not only actions). Counted once per platform, on their newest version. iOS versions follow OTA updates.",
      segments: active.versions,
    },
    requestsThrough: req.through,
    ...(activation ? { activation } : {}),
    ...(pushFunnel ? { pushFunnel } : {}),
    ...(hardware !== undefined ? { hardware } : {}),
  };
}
