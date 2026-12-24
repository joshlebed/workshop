// TEMPORARY, for the Neon → Supabase move (docs/db-move-runbook.md). Invoked by
// hand, never on a schedule and never in a user's request. Remove with
// db/router.ts.
//
// `{ "job": "db-shadow" }` proves Lambda can reach the standby database:
// connect time, round-trip times and one transaction. It never touches the
// active database, so a hundred can run at once without using its connections.
//
// `{ "job": "db-shadow", "compare": true }` also runs the reads below on both
// databases and compares the results. Run it straight after `ops:db-move pass`;
// writes made in between show up as a difference. Read-only on both sides.
//
// Returns names, counts and timings only, never rows.

import { createHash } from "node:crypto";
import type postgres from "postgres";
import { connect } from "../db/client.js";
import { getConfig } from "../lib/config.js";

/**
 * Shaped like the apps' own reads, and picked for what could differ between two
 * databases holding identical rows: text sort order, numeric and time output,
 * JSON, enums, arrays, and window functions.
 */
const READS: Record<string, string> = {
  games_by_title: `select id, title, normalized_url, score_direction, score_spec, summary_spec
    from games order by title, id`,
  games_search: `select id, title from games where title ilike '%e%' order by lower(title), id limit 50`,
  my_lists: `select m.user_id, m.role, m.pinned_at, l.id, l.name, l.modules, l.item_kind, l.updated_at,
      (select count(*) from items i where i.list_id = l.id and i.archived_at is null) as item_count
    from list_members m join lists l on l.id = m.list_id
    order by m.user_id, m.pinned_at desc nulls last, l.updated_at desc, l.id`,
  list_items: `select list_id, id, title, note, kind, content, completed, order_key from items
    where archived_at is null order by list_id, order_key nulls last, created_at desc, id`,
  standings: `select game_id, period_key, user_id, score_value, score_summary,
      rank() over (partition by game_id, period_key order by score_value desc nulls last) as place
    from game_scores where period_key >= to_char(now() - interval '14 days', 'YYYY-MM-DD')
    order by game_id, period_key, place, user_id`,
  score_stats: `select game_id, count(*), avg(score_value), min(created_at), max(updated_at)
    from game_scores group by game_id order by game_id`,
  my_games: `select user_id, game_id, position, added_at from user_games
    order by user_id, position nulls last, added_at desc, game_id`,
  friends: `select user_low, user_high, source, created_at from friendships
    order by user_low, user_high`,
  people_by_name: `select id, display_name, avatar_key from users order by lower(display_name), id`,
  activity: `select id, list_id, event_type, payload, created_at from activity_events
    order by created_at desc, id limit 500`,
};

const ROUND_TRIPS = 10;

interface Shadow {
  ok: boolean;
  connectMs: number;
  roundTripMs: { median: number; max: number };
  differing?: string[];
  readMs?: Record<string, { active: number; standby: number }>;
}

const since = (start: number) => Math.round((performance.now() - start) * 10) / 10;

async function digest(sql: postgres.Sql, query: string) {
  const start = performance.now();
  const rows = await sql.begin("read only", (tx) => tx.unsafe(query));
  const hash = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  return { hash, ms: since(start) };
}

export async function runDbShadowJob(compare: boolean): Promise<Shadow | { skipped: string }> {
  const { databaseUrl, databaseStandbyUrl } = getConfig();
  if (!databaseStandbyUrl) return { skipped: "no standby database configured" };
  const standby = connect(databaseStandbyUrl);
  const active = compare ? connect(databaseUrl) : null;
  try {
    const start = performance.now();
    await standby.unsafe("select 1");
    const connectMs = since(start);

    const trips: number[] = [];
    for (let i = 0; i < ROUND_TRIPS; i++) {
      const sent = performance.now();
      const [row] = await standby.unsafe<{ n: number }[]>("select $1::int as n", [i]);
      if (row?.n !== i) throw new Error("standby returned another query's result");
      trips.push(since(sent));
    }
    await standby.begin("read only", (tx) => tx.unsafe("select 1"));
    trips.sort((a, b) => a - b);
    const roundTripMs = {
      median: trips[Math.floor(trips.length / 2)] ?? 0,
      max: trips.at(-1) ?? 0,
    };
    if (!active) return { ok: true, connectMs, roundTripMs };

    const differing: string[] = [];
    const readMs: NonNullable<Shadow["readMs"]> = {};
    for (const [name, query] of Object.entries(READS)) {
      const [a, b] = await Promise.all([digest(active, query), digest(standby, query)]);
      if (a.hash !== b.hash) differing.push(name);
      readMs[name] = { active: a.ms, standby: b.ms };
    }
    return { ok: differing.length === 0, connectMs, roundTripMs, differing, readMs };
  } finally {
    await Promise.all([standby.end({ timeout: 1 }), active?.end({ timeout: 1 })]);
  }
}
