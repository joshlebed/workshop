// The pokes v2 inbox (docs/highscore-pokes-v2.md, "Inbox"). No table stores
// inbox rows: it is a read over three sources, received only, for the last
// `INBOX_DAYS`:
//
// - `game_nudges` where the viewer is the recipient (`game_nudges_recipient_idx`):
//   pokes and challenges;
// - `friendships` the viewer asked for (`requested_by`, `source = 'request'`):
//   "{name} accepted your friend request";
// - `challenge_link_joins` that made a friendship, on links the viewer minted:
//   "{name} joined through your {game} challenge".
//
// Rows from someone the viewer is no longer friends with, or who is blocked
// either way, are dropped. Unread = newer than the `inbox.opened` user flag,
// which the first v2 home read stamps if it is missing (so nothing from before
// the switch counts).
// `loadInbox` returns rows; `countInboxUnread` runs the same filters as counts
// only, for the Games home badge.

import {
  CHALLENGE_LINK_INSTANT_DAYS,
  INBOX_DAYS,
  USER_FLAG_KEYS,
} from "@workshop/shared/constants";
import type { InboxGame, InboxItem, InboxResponse } from "@workshop/shared/games";
import { and, eq, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client.js";
import { userFlags } from "../db/schema.js";
import { toIsoString } from "./dates.js";
import { executeRows } from "./sql.js";

/** Per-source safety cap on rows read; a week of pokes is far below it. */
const INBOX_SOURCE_LIMIT = 200;

const openedValueSchema = z.object({ at: z.string().datetime({ offset: true }) });

/** When the viewer last opened the inbox; null = never (or an unreadable flag). */
export async function inboxOpenedAt(viewerId: string): Promise<Date | null> {
  const [row] = await getDb()
    .select({ value: userFlags.value })
    .from(userFlags)
    .where(and(eq(userFlags.userId, viewerId), eq(userFlags.key, USER_FLAG_KEYS.inboxOpened)))
    .limit(1);
  const parsed = openedValueSchema.safeParse(row?.value);
  return parsed.success ? new Date(parsed.data.at) : null;
}

/** Stamps the `inbox.opened` flag with `at`. */
export async function markInboxOpened(viewerId: string, at: Date): Promise<void> {
  const value = { at: at.toISOString() };
  await getDb()
    .insert(userFlags)
    .values({ userId: viewerId, key: USER_FLAG_KEYS.inboxOpened, value, updatedAt: at })
    .onConflictDoUpdate({
      target: [userFlags.userId, userFlags.key],
      set: { value, updatedAt: at },
    });
}

/**
 * Stamps `inbox.opened` with `at` only when the viewer has none (insert only):
 * the first time a v2 home asks for the badge. Without it, every poke from the
 * week before the switch would count as unread for everyone at once.
 */
async function stampInboxOpenedIfNever(viewerId: string, at: Date): Promise<void> {
  await getDb()
    .insert(userFlags)
    .values({
      userId: viewerId,
      key: USER_FLAG_KEYS.inboxOpened,
      value: { at: at.toISOString() },
      updatedAt: at,
    })
    .onConflictDoNothing({ target: [userFlags.userId, userFlags.key] });
}

/** Start of the inbox window. */
function windowStart(now: Date): Date {
  return new Date(now.getTime() - INBOX_DAYS * 86_400_000);
}

/** `a` and `b` are friends now and neither has blocked the other. */
function stillFriends(a: SQL, b: SQL): SQL {
  return sql`EXISTS (
      SELECT 1 FROM friendships fr
      WHERE (fr.user_low = ${a} AND fr.user_high = ${b}) OR (fr.user_low = ${b} AND fr.user_high = ${a})
    )
    AND NOT EXISTS (
      SELECT 1 FROM user_blocks ub
      WHERE (ub.blocker_id = ${a} AND ub.blocked_id = ${b}) OR (ub.blocker_id = ${b} AND ub.blocked_id = ${a})
    )`;
}

/** The three sources' FROM + WHERE, shared by the rows and the counts. */
function sources(viewerId: string, since: Date) {
  const viewer = sql`${viewerId}::uuid`;
  const sinceIso = since.toISOString();
  const linksSinceIso = new Date(
    since.getTime() - CHALLENGE_LINK_INSTANT_DAYS * 86_400_000,
  ).toISOString();
  return {
    nudges: sql`FROM game_nudges n
      WHERE n.recipient_id = ${viewer} AND n.created_at > ${sinceIso}::timestamptz
        AND ${stillFriends(viewer, sql`n.sender_id`)}`,
    accepted: sql`FROM friendships f
      WHERE f.requested_by = ${viewer} AND f.source = 'request'
        AND f.created_at > ${sinceIso}::timestamptz
        AND NOT EXISTS (
          SELECT 1 FROM user_blocks ub
          WHERE (ub.blocker_id = f.user_low AND ub.blocked_id = f.user_high)
             OR (ub.blocker_id = f.user_high AND ub.blocked_id = f.user_low)
        )`,
    // An instant join happens within CHALLENGE_LINK_INSTANT_DAYS of the
    // link's minting, so only links minted after (since − that) can have one:
    // that bound keeps this on `challenge_links_challenger_idx` instead of
    // every link the viewer ever minted.
    joins: sql`FROM challenge_link_joins j
      JOIN challenge_links l ON l.id = j.link_id
      WHERE l.challenger_id = ${viewer}
        AND l.created_at > ${linksSinceIso}::timestamptz
        AND j.friendship_created
        AND j.created_at > ${sinceIso}::timestamptz
        AND ${stillFriends(viewer, sql`j.user_id`)}`,
  };
}

/**
 * Unread inbox items: the same three sources and filters as `loadInbox`,
 * counted in SQL, newer than the last open. A viewer who never opened the
 * inbox gets the flag stamped now and a zero (never while impersonating: then
 * nothing is written, and the badge reads zero all the same).
 */
export async function countInboxUnread(
  viewerId: string,
  opts: { now?: Date; impersonating?: boolean } = {},
): Promise<number> {
  const now = opts.now ?? new Date();
  const opened = await inboxOpenedAt(viewerId);
  if (!opened) {
    if (!opts.impersonating) await stampInboxOpenedIfNever(viewerId, now);
    return 0;
  }
  const start = windowStart(now);
  const since = new Date(Math.max(opened.getTime(), start.getTime()));
  const s = sources(viewerId, since);
  const [row] = await executeRows<{ n: number | string }>(
    getDb(),
    sql`SELECT
      (SELECT count(*) ${s.nudges})
      + (SELECT count(*) ${s.accepted})
      + (SELECT count(*) ${s.joins}) AS n`,
  );
  return Number(row?.n ?? 0);
}

interface PersonCols {
  user_id: string;
  display_name: string | null;
  avatar_version: string | null;
}

interface GameCols {
  game_id: string;
  game_title: string;
  game_icon_url: string | null;
}

type NudgeRow = PersonCols &
  GameCols & {
    kind: string;
    period_key: string;
    at: Date | string;
  };

type AcceptedRow = PersonCols & { at: Date | string };

type JoinRow = PersonCols & GameCols & { link_id: string; period_key: string; at: Date | string };

const personSql = (idCol: SQL) => sql`u.id AS user_id, u.display_name,
  left(md5(u.avatar_key), 8) AS avatar_version
  FROM users u WHERE u.id = ${idCol}`;

const gameCols = sql`g.id AS game_id, g.title AS game_title, g.icon_url AS game_icon_url`;

function toPerson(row: PersonCols) {
  return { id: row.user_id, displayName: row.display_name, avatarVersion: row.avatar_version };
}

function toGame(row: GameCols): InboxGame {
  return { id: row.game_id, title: row.game_title, iconUrl: row.game_icon_url };
}

export async function loadInbox(viewerId: string, now: Date = new Date()): Promise<InboxResponse> {
  const db = getDb();
  const s = sources(viewerId, windowStart(now));
  const [opened, nudgeRows, acceptedRows, joinRows] = await Promise.all([
    inboxOpenedAt(viewerId),
    executeRows<NudgeRow>(
      db,
      sql`SELECT n.kind, n.period_key, n.created_at AS at, p.*, ${gameCols}
        FROM (SELECT n.* ${s.nudges} ORDER BY n.created_at DESC LIMIT ${INBOX_SOURCE_LIMIT}) n
        JOIN games g ON g.id = n.game_id
        CROSS JOIN LATERAL (SELECT ${personSql(sql`n.sender_id`)}) p`,
    ),
    executeRows<AcceptedRow>(
      db,
      sql`SELECT f.created_at AS at, p.*
        FROM (SELECT f.* ${s.accepted} ORDER BY f.created_at DESC LIMIT ${INBOX_SOURCE_LIMIT}) f
        CROSS JOIN LATERAL (SELECT ${personSql(
          sql`CASE WHEN f.user_low = ${viewerId}::uuid THEN f.user_high ELSE f.user_low END`,
        )}) p`,
    ),
    executeRows<JoinRow>(
      db,
      sql`SELECT j.link_id, j.period_key, j.created_at AS at, p.*, ${gameCols}
        FROM (
          SELECT j.link_id, j.user_id, j.created_at, l.game_id, l.period_key ${s.joins}
          ORDER BY j.created_at DESC LIMIT ${INBOX_SOURCE_LIMIT}
        ) j
        JOIN games g ON g.id = j.game_id
        CROSS JOIN LATERAL (SELECT ${personSql(sql`j.user_id`)}) p`,
    ),
  ]);

  const items: InboxItem[] = [
    ...nudgeRows.map(
      (r): InboxItem => ({
        id: `nudge:${r.user_id}:${r.game_id}:${r.period_key}`,
        at: toIsoString(r.at),
        user: toPerson(r),
        kind: r.kind === "challenge" ? "challenge" : "poke",
        game: toGame(r),
        periodKey: r.period_key,
      }),
    ),
    ...acceptedRows.map(
      (r): InboxItem => ({
        id: `friend:${r.user_id}`,
        at: toIsoString(r.at),
        user: toPerson(r),
        kind: "friend_accepted",
      }),
    ),
    ...joinRows.map(
      (r): InboxItem => ({
        id: `join:${r.link_id}:${r.user_id}`,
        at: toIsoString(r.at),
        user: toPerson(r),
        kind: "link_joined",
        game: toGame(r),
        periodKey: r.period_key,
      }),
    ),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id.localeCompare(b.id)));

  const openedIso = opened ? opened.toISOString() : null;
  return {
    items,
    unreadCount: openedIso ? items.filter((item) => item.at > openedIso).length : items.length,
    openedAt: openedIso,
  };
}
