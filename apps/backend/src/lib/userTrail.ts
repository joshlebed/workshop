// What a user did after signing up, in order: the operator's answer to "this
// new player never added a game / friend / score on day one; what happened?".
// Read by `ops:user-trail` (scripts/user-trail.ts), read-only.
//
// Two sources, merged on time:
//   - the database: everything the user wrote (games, scores, friendships,
//     requests, push prompt answers, flags, feedback, pokes, links), plus
//     milestones and the signup itself;
//   - optionally the request log (CloudWatch, one line per API request), which
//     shows the screens they opened without writing anything (a
//     `GET /v1/games/discovery` with no `POST /v1/games` after it is someone
//     who opened Add game and left).
//
// "Stalled" = an account that did not reach first friend, first game or first
// score within 24h of signing up, the same day-1 window as the admin
// activation table (`lib/adminActivation.ts`).

import { sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { runLogsInsightsQuery } from "./logsInsights.js";
import { type DbClient, executeRows } from "./sql.js";

const DAY_ONE_MILESTONES = ["first_friend", "first_game", "first_score"] as const;
const DAY_MS = 86_400_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TrailUser {
  id: string;
  label: string;
  email: string | null;
  createdAt: Date;
  signupSource: string | null;
  referredBy: string | null;
  /** Day-1 milestones (of `DAY_ONE_MILESTONES`) not reached within 24h of signup. */
  missed: string[];
}

export interface TrailEvent {
  at: Date;
  source: "db" | "log";
  what: string;
}

interface UserRow {
  id: string;
  label: string;
  email: string | null;
  created_at: Date | string;
  signup_source: string | null;
  referred_by: string | null;
  reached: Record<string, string> | null;
}

const userColumns = sql`
  u.id, coalesce(nullif(trim(u.display_name), ''), u.email, u.id::text) AS label, u.email,
  u.created_at, u.signup_source,
  (SELECT coalesce(nullif(trim(r.display_name), ''), r.email, r.id::text)
     FROM users r WHERE r.id = u.referred_by_user_id) AS referred_by,
  (SELECT jsonb_object_agg(m.key, m.reached_at) FROM user_milestones m
     WHERE m.user_id = u.id AND m.key IN ('first_friend', 'first_game', 'first_score')) AS reached`;

function toTrailUser(row: UserRow): TrailUser {
  const createdAt = new Date(row.created_at);
  const reached = row.reached ?? {};
  return {
    id: row.id,
    label: row.label,
    email: row.email,
    createdAt,
    signupSource: row.signup_source,
    referredBy: row.referred_by,
    missed: DAY_ONE_MILESTONES.filter((key) => {
      const at = reached[key];
      return !at || new Date(at).getTime() - createdAt.getTime() >= DAY_MS;
    }),
  };
}

/** One user by id or email. */
export async function findTrailUser(
  idOrEmail: string,
  db: DbClient = getDb(),
): Promise<TrailUser | null> {
  const where = UUID_RE.test(idOrEmail)
    ? sql`u.id = ${idOrEmail}`
    : sql`lower(u.email) = lower(${idOrEmail})`;
  const [row] = await executeRows<UserRow>(
    db,
    sql`SELECT ${userColumns} FROM users u WHERE ${where} LIMIT 1`,
  );
  return row ? toTrailUser(row) : null;
}

/** Accounts created in the last `days` (at least 24h old) that missed a day-1 milestone, newest first. */
export async function findStalledSignups(
  days: number,
  now: Date = new Date(),
  db: DbClient = getDb(),
): Promise<TrailUser[]> {
  const rows = await executeRows<UserRow>(
    db,
    sql`SELECT ${userColumns} FROM users u
        WHERE u.created_at >= ${new Date(now.getTime() - days * DAY_MS).toISOString()}::timestamptz
          AND u.created_at <= ${new Date(now.getTime() - DAY_MS).toISOString()}::timestamptz
        ORDER BY u.created_at DESC`,
  );
  return rows.map(toTrailUser).filter((user) => user.missed.length > 0);
}

/** Everything the user wrote between `from` and `to`, from the database. */
export async function loadDbTrail(
  userId: string,
  from: Date,
  to: Date,
  db: DbClient = getDb(),
): Promise<TrailEvent[]> {
  const name = (id: ReturnType<typeof sql> | string) =>
    sql`(SELECT coalesce(nullif(trim(x.display_name), ''), x.email, x.id::text)
      FROM users x WHERE x.id = ${typeof id === "string" ? sql.raw(id) : id})`;
  const title = (col: string) => sql.raw(`(SELECT g.title FROM games g WHERE g.id = ${col})`);
  const rows = await executeRows<{ at: Date | string; what: string }>(
    db,
    sql`
    SELECT * FROM (
      SELECT reached_at AS at, 'milestone ' || key AS what
        FROM user_milestones WHERE user_id = ${userId}
      UNION ALL
      SELECT added_at, 'added game "' || ${title("ug.game_id")} || '"'
        FROM user_games ug WHERE user_id = ${userId}
      UNION ALL
      SELECT created_at, 'posted a score on "' || ${title("s.game_id")} || '" for ' || period_key
          || ' (' || coalesce(entry_source, 'unknown entry') || ', ' || coalesce(parse_status, 'legacy') || ')'
        FROM game_score_credits s WHERE user_id = ${userId}
      UNION ALL
      SELECT created_at, 'became friends with ' ||
          ${name(sql`CASE WHEN f.user_low = ${userId} THEN f.user_high ELSE f.user_low END`)}
          || ' (' || coalesce(source, 'unknown source')
          || CASE WHEN requested_by = ${userId} THEN ', they asked' WHEN requested_by IS NULL THEN '' ELSE ', the friend asked' END || ')'
        FROM friendships f WHERE user_low = ${userId} OR user_high = ${userId}
      UNION ALL
      SELECT created_at, 'has a pending friend request to ' || ${name("fr.invitee_id")}
        FROM friend_requests fr WHERE inviter_id = ${userId} AND invitee_id IS NOT NULL
      UNION ALL
      SELECT created_at, 'has a pending friend request from ' || ${name("fr.inviter_id")}
        FROM friend_requests fr WHERE invitee_id = ${userId}
      UNION ALL
      SELECT created_at, 'made their friend invite link'
        FROM friend_requests WHERE inviter_id = ${userId} AND invitee_id IS NULL
      UNION ALL
      SELECT created_at, 'push prompt: ' || stage || ' (asked by ' || trigger || ')'
        FROM push_prompt_events WHERE user_id = ${userId}
      UNION ALL
      SELECT created_at, 'registered a push token (' || coalesce(timezone, 'no timezone') || ')'
        FROM push_tokens WHERE user_id = ${userId}
      UNION ALL
      SELECT updated_at, 'set flag ' || key || ' ' || left(value::text, 80)
        FROM user_flags WHERE user_id = ${userId}
      UNION ALL
      SELECT created_at, 'sent feedback: ' || left(regexp_replace(body, '\\s+', ' ', 'g'), 120)
        FROM feedback WHERE user_id = ${userId}
      UNION ALL
      SELECT created_at, 'sent a ' || kind || ' to ' || ${name("n.recipient_id")} || ' on "' || ${title("n.game_id")} || '"'
        FROM game_nudges n WHERE sender_id = ${userId}
      UNION ALL
      SELECT created_at, 'received a ' || kind || ' from ' || ${name("n.sender_id")} || ' on "' || ${title("n.game_id")} || '"'
        FROM game_nudges n WHERE recipient_id = ${userId}
      UNION ALL
      SELECT created_at, 'made a challenge link for "' || ${title("cl.game_id")} || '"'
        FROM challenge_links cl WHERE challenger_id = ${userId}
      UNION ALL
      SELECT j.created_at, 'joined through ' || ${name("cl.challenger_id")} || '''s challenge link'
          || CASE WHEN j.friendship_created THEN ' (friends at once)' ELSE ' (request sent)' END
        FROM challenge_link_joins j JOIN challenge_links cl ON cl.id = j.link_id WHERE j.user_id = ${userId}
      UNION ALL
      SELECT created_at, 'blocked ' || ${name("b.blocked_id")}
        FROM user_blocks b WHERE blocker_id = ${userId}
    ) t
    WHERE at >= ${from.toISOString()}::timestamptz AND at <= ${to.toISOString()}::timestamptz
    ORDER BY at`,
  );
  return rows.map((row) => ({ at: new Date(row.at), source: "db" as const, what: row.what }));
}

/** API requests and client telemetry the user made between `from` and `to`, from CloudWatch. */
export async function loadLogTrail(
  userId: string,
  from: Date,
  to: Date,
  runQuery: typeof runLogsInsightsQuery = runLogsInsightsQuery,
): Promise<TrailEvent[]> {
  if (!UUID_RE.test(userId)) throw new Error("user id must be a uuid");
  const rows = await runQuery({
    queryString: `filter user_id = "${userId}"
| fields @timestamp, kind, msg, method, coalesce(route, path) as rt, path, status, platform, app_version
| sort @timestamp asc
| limit 1000`,
    start: from,
    end: to,
    timeoutMs: 60_000,
  });
  return rows.map((row) => ({
    at: new Date(`${(row["@timestamp"] ?? "").replace(" ", "T")}Z`),
    source: "log" as const,
    what:
      row.kind === "request"
        ? `${row.method} ${row.path} ${row.status}${row.platform ? ` · ${row.platform} ${row.app_version ?? ""}`.trimEnd() : ""}`
        : `log: ${row.msg ?? row.kind ?? "?"}`,
  }));
}

function offset(ms: number): string {
  const sign = ms < 0 ? "-" : "+";
  const total = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${sign}${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Plain text: a header, then one line per event, timed from signup. */
export function renderTrail(user: TrailUser, events: TrailEvent[], note?: string): string {
  const header = [
    `${user.label}${user.email && user.email !== user.label ? ` <${user.email}>` : ""} · ${user.id}`,
    `signed up ${user.createdAt.toISOString()} · source ${user.signupSource ?? "unrecorded"}${user.referredBy ? ` · referred by ${user.referredBy}` : ""}`,
    `day 1 missed: ${user.missed.length ? user.missed.join(", ") : "none"}`,
    ...(note ? [note] : []),
  ];
  const sorted = [...events].sort(
    (a, b) => a.at.getTime() - b.at.getTime() || a.source.localeCompare(b.source),
  );
  const lines = sorted.map(
    (e) =>
      `  ${offset(e.at.getTime() - user.createdAt.getTime())}  ${e.source === "db" ? "●" : " "} ${e.what}`,
  );
  return [...header, ...(lines.length ? lines : ["  (nothing recorded)"])].join("\n");
}
