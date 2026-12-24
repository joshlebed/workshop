/**
 * TEMPORARY: moves the production database between Neon and Supabase with no
 * failed requests. Plan and gates: docs/db-move-runbook.md. Pairs with
 * src/db/router.ts; remove both after sign-off.
 *
 *   MOVE_SOURCE_URL=… MOVE_TARGET_URL=… pnpm --filter @workshop/backend run ops:db-move status
 *   … ops:db-move pass                      copy changes; the source stays fully in use
 *   … ops:db-move handoff --confirm=<target host>   OPERATOR "GO" ONLY for production
 *
 * Both URLs must be session connections as the schema owner (never port 6543).
 *
 * `pass` makes the target identical to a snapshot of the source, table by table:
 * hash both sides, then copy only the rows that differ, deletes included.
 *
 * `handoff` holds writes on the source with table locks (reads continue, writers
 * wait), copies the last changes, compares every changed row, and renames the source's
 * `public` schema to `public_moved` in the same transaction. That commit is the
 * switch. Until it, any error or timeout rolls back and the source carries on.
 * Server-side timeouts release the locks even if this process dies.
 *
 * SAFETY RULE for every handoff, hand-backs included: Lambda's default
 * DATABASE_URL must already point at the current source, with older containers
 * drained. Otherwise a container that starts on the target could write to it
 * before the source is fenced.
 *
 * Output has table names, counts and timings only — never row data or URLs.
 */
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { MOVED_SCHEMA } from "../src/db/router.js";

type Sql = postgres.Sql;
type Tx = Pick<postgres.Sql, "unsafe">;
interface Table {
  name: string;
  key: string[];
  columns: string[];
}
type Hashes = Map<string, string>;

const LOCK_WAIT_MS = 150;
const HOLD_LIMIT_MS = 2_000;

const id = (name: string) => `"${name.replaceAll('"', '""')}"`;

export function connectForMove(url: string): Sql {
  if (new URL(url).port === "6543") throw new Error("use the session port, not 6543");
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const options = {
    ssl: local ? (false as const) : ("require" as const),
    max: 1,
    prepare: false,
    connect_timeout: 10,
    // Row text must render identically on both sides to be compared.
    connection: { TimeZone: "UTC", DateStyle: "ISO, MDY", extra_float_digits: "1" },
    onnotice() {},
  };
  return postgres(url, options);
}

export async function appSchema(sql: Tx): Promise<string> {
  const rows = await sql.unsafe<{ n: string }[]>(
    `select nspname n from pg_namespace where nspname in ('public', '${MOVED_SCHEMA}')`,
  );
  // A re-created empty `public` must never hide the fence.
  return rows.some((r) => r.n === MOVED_SCHEMA) ? MOVED_SCHEMA : "public";
}

/** Every table, parents before children. Refuses shapes the copy can't handle. */
export async function loadTables(sql: Tx): Promise<Table[]> {
  const schema = await appSchema(sql);
  const tables = await sql.unsafe<Table[]>(
    `select c.relname as name,
       array(select a.attname::text from pg_index i
         cross join unnest(i.indkey) with ordinality k(n, o)
         join pg_attribute a on a.attrelid = c.oid and a.attnum = k.n
         where i.indrelid = c.oid and i.indisprimary order by o) as key,
       array(select attname::text from pg_attribute
         where attrelid = c.oid and attnum > 0 and not attisdropped order by attnum) as columns
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and n.nspname = $1 order by 1`,
    [schema],
  );
  const links = await sql.unsafe<{ child: string; parent: string }[]>(
    `select distinct a.relname child, b.relname parent from pg_constraint k
     join pg_class a on a.oid = k.conrelid join pg_class b on b.oid = k.confrelid
     join pg_namespace n on n.oid = a.relnamespace
     where k.contype = 'f' and k.conrelid <> k.confrelid and n.nspname = $1`,
    [schema],
  );
  const [extra] = await sql.unsafe<{ n: number }[]>(
    `select ((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = $1 and c.relkind in ('S', 'v', 'm', 'f'))
      + (select count(*) from pg_attribute a join pg_class c on c.oid = a.attrelid
         join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1
         and c.relkind = 'r' and (a.attidentity <> '' or a.attgenerated <> ''))
      + (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = $1 and not t.tgisinternal))::int n`,
    [schema],
  );
  if (extra?.n) throw new Error("schema has sequences, views, triggers or generated columns");
  const noKey = tables.find((t) => t.key.length === 0);
  if (noKey) throw new Error(`table ${noKey.name} has no primary key`);

  const waiting = new Map(tables.map((t) => [t.name, t]));
  const ordered: Table[] = [];
  while (waiting.size) {
    const ready = [...waiting.values()].filter(
      (t) => !links.some((l) => l.child === t.name && waiting.has(l.parent)),
    );
    if (!ready.length) throw new Error("foreign keys form a cycle");
    for (const t of ready) {
      ordered.push(t);
      waiting.delete(t.name);
    }
  }
  return ordered;
}

/** `rows:checksum` per table, over the full text of every row. */
export async function hashTables(sql: Tx, tables: Table[], schema: string): Promise<Hashes> {
  if (!tables.length) return new Map();
  const rows = await sql.unsafe<{ t: string; n: number; h: string }[]>(
    tables
      .map(
        (t) => `select '${t.name}' t, count(*)::int n,
          md5(coalesce(string_agg(h, '' order by h collate "C"), '')) h
          from (select md5(r::text) h from ${schema}.${id(t.name)} r) x`,
      )
      .join(" union all "),
  );
  return new Map(rows.map((r) => [r.t, `${r.n}:${r.h}`]));
}

const differing = (a: Hashes, b: Hashes) =>
  new Set([...a].filter(([name, hash]) => b.get(name) !== hash).map(([name]) => name));

/** Rows are sent in batches so one statement never carries a whole table. */
const BATCH = 2_000;
function* batches<T>(items: T[]) {
  for (let i = 0; i < items.length; i += BATCH) yield items.slice(i, i + BATCH);
}

const keyOf = (t: Table) => `jsonb_build_array(${t.key.map(id).join(", ")})::text`;

/** Per table: primary key → where the row sits and its checksum. */
type Listing = Map<string, Map<string, { at: string; hash: string }>>;

async function listRows(sql: Tx, tables: Table[], schema: string): Promise<Listing> {
  const listing: Listing = new Map(tables.map((t) => [t.name, new Map()]));
  if (!tables.length) return listing;
  const rows = await sql.unsafe<{ t: string; k: string; at: string; h: string }[]>(
    tables
      .map(
        (t) => `select '${t.name}' t, ${keyOf(t)} k, r.ctid::text at, md5(r::text) h
          from ${schema}.${id(t.name)} r`,
      )
      .join(" union all "),
  );
  for (const r of rows) listing.get(r.t)?.set(r.k, { at: r.at, hash: r.h });
  return listing;
}

/**
 * Makes the target's `tables` equal the source's and proves it row by row.
 * Both listings must still be true: the source under a snapshot or a lock, the
 * target locked by the caller. Rows are found by position (`ctid`), because
 * looking them up by key would rescan whole tables during the write pause.
 */
async function copyRows(
  source: Tx,
  sourceSchema: string,
  from: Listing,
  target: Tx,
  targetSchema: string,
  to: Listing,
  tables: Table[],
): Promise<number> {
  const empty: Listing extends Map<string, infer R> ? R : never = new Map();
  // Statements go out back to back; the session runs them in this order.
  const writes: Promise<unknown>[] = [];
  let changed = 0;
  for (const { name } of [...tables].reverse()) {
    const want = from.get(name) ?? empty;
    const have = to.get(name) ?? empty;
    const stale = [...have].filter(([key]) => !want.has(key));
    for (const rows of batches(stale)) {
      changed += rows.length;
      writes.push(
        target
          .unsafe(`delete from ${targetSchema}.${id(name)} where ctid = any($1::tid[])`, [
            rows.map(([, row]) => row.at),
          ])
          .execute(),
      );
      for (const [key] of rows) have.delete(key);
    }
  }
  const reads = tables.flatMap((table) => {
    const have = to.get(table.name) ?? empty;
    const fresh = [...(from.get(table.name) ?? empty)].filter(
      ([key, row]) => have.get(key)?.hash !== row.hash,
    );
    return [...batches(fresh)].map((rows) => ({
      table,
      rows: source
        .unsafe<{ x: string }[]>(
          `select r::text x from ${sourceSchema}.${id(table.name)} r where ctid = any($1::tid[])`,
          [rows.map(([, row]) => row.at)],
        )
        .execute(),
    }));
  });
  const fetched = await Promise.all(reads.map((r) => r.rows));
  for (const [i, { table }] of reads.entries()) {
    const rows = fetched[i] ?? [];
    const relation = `${targetSchema}.${id(table.name)}`;
    const rest = table.columns.filter((c) => !table.key.includes(c));
    const set = rest.map((c) => `${id(c)} = excluded.${id(c)}`).join(", ");
    changed += rows.length;
    writes.push(
      target
        .unsafe<{ k: string; h: string }[]>(
          `insert into ${relation} as r select (v.x::${relation}).* from unnest($1::text[]) v(x)
           on conflict (${table.key.map(id).join(", ")}) do ${set ? `update set ${set}` : "nothing"}
           returning ${keyOf(table)} k, md5(r::text) h`,
          [rows.map((r) => r.x)],
        )
        .execute()
        .then((written) => {
          const have = to.get(table.name) ?? empty;
          for (const w of written) have.set(w.k, { at: "", hash: w.h });
        }),
    );
  }
  await Promise.all(writes);

  for (const { name } of tables) {
    const want = from.get(name) ?? empty;
    const have = to.get(name) ?? empty;
    const same =
      want.size === have.size && [...want].every(([key, row]) => have.get(key)?.hash === row.hash);
    if (!same) throw new Error(`copy mismatch in ${name}`);
  }
  return changed;
}

const lockAll = (tables: Table[], schema: string) =>
  `lock table ${tables.map((t) => `${schema}.${id(t.name)}`).join(", ")} in exclusive mode`;

/** The migration journal lives outside `public` and must already match. */
export async function journal(sql: Tx): Promise<string> {
  const [row] = await sql.unsafe<{ j: string }[]>(
    `select (select count(*) || ':' || md5(string_agg(id || hash || created_at, ',' order by id))
       from drizzle.__drizzle_migrations)
     || ':' || (select last_value || is_called::text from drizzle.__drizzle_migrations_id_seq) j`,
  );
  return row?.j ?? "";
}

async function assertSameShape(source: Sql, target: Sql, tables: Table[]) {
  const other = await loadTables(target);
  const shape = (list: Table[]) =>
    JSON.stringify(
      list
        .map((t) => [t.name, t.key, t.columns])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    );
  if (shape(other) !== shape(tables)) throw new Error("source and target schemas differ");
  if ((await journal(source)) !== (await journal(target))) {
    throw new Error("migration journals differ");
  }
}

/** Copies a consistent snapshot of the source. Nothing on the source waits. */
export async function pass(source: Sql, target: Sql, tables: Table[]): Promise<number> {
  await assertSameShape(source, target, tables);
  const [from, to] = [await appSchema(source), await appSchema(target)];
  if (from !== "public") throw new Error("the source has already handed over");
  return (await source.begin("isolation level repeatable read read only", async (s) => {
    const changed = differing(
      await hashTables(s, tables, from),
      await hashTables(target, tables, to),
    );
    if (!changed.size) return 0;
    const list = tables.filter((x) => changed.has(x.name));
    return target.begin(async (t) => {
      await t.unsafe(lockAll(tables, to));
      const [want, have] = await Promise.all([listRows(s, list, from), listRows(t, list, to)]);
      const rows = await copyRows(s, from, want, t, to, have, list);
      const bad = differing(await hashTables(s, list, from), await hashTables(t, list, to));
      if (bad.size) throw new Error(`copy mismatch in ${[...bad].join(", ")}`);
      return rows;
    });
  })) as number;
}

export interface HandoffResult {
  /** How long writes on the source waited. */
  holdMs: number;
  rows: number;
}

/** The switch. Resolves only once the source is fenced; otherwise it carries on. */
export async function handoff(
  source: Sql,
  target: Sql,
  tables: Table[],
  hooks: { locked?: () => Promise<void>; copied?: () => Promise<void> } = {},
): Promise<HandoffResult> {
  await assertSameShape(source, target, tables);
  if ((await appSchema(source)) !== "public") throw new Error("the source has already handed over");
  const targetSchema = await appSchema(target);
  let started = 0;
  let rows = 0;
  let opened = false;
  // Driven by hand because it must open before the source's transaction and
  // commit inside it. Its locks keep the listing below true until then.
  const t = await target.reserve();
  try {
    await t.unsafe("begin");
    await t.unsafe(`set local lock_timeout = '2s'`);
    await t.unsafe(lockAll(tables, targetSchema));
    const before = await hashTables(t, tables, targetSchema);
    const have = await listRows(t, tables, targetSchema);

    await source.begin(async (s) => {
      for (const [name, ms] of [
        ["lock_timeout", LOCK_WAIT_MS],
        ["idle_in_transaction_session_timeout", HOLD_LIMIT_MS],
        ["transaction_timeout", HOLD_LIMIT_MS],
      ]) {
        await s.unsafe(`set local ${name} = '${ms}ms'`);
      }
      started = performance.now();
      await s.unsafe(lockAll(tables, "public"));
      await hooks.locked?.();
      const want = await hashTables(s, tables, "public");
      const changed = tables.filter((x) => want.get(x.name) !== before.get(x.name));
      const from = await listRows(s, changed, "public");
      rows = await copyRows(s, "public", from, t, targetSchema, have, changed);
      await hooks.copied?.();
      if (targetSchema !== "public") {
        await t.unsafe(`alter schema ${targetSchema} rename to public`);
        opened = true;
      }
      await t.unsafe("commit");
      await s.unsafe(`alter schema public rename to ${MOVED_SCHEMA}`);
    });
  } catch (error) {
    await t.unsafe("rollback").catch(() => {});
    throw Object.assign(error as Error, { reopened: opened });
  } finally {
    t.release();
  }
  return { holdMs: performance.now() - started, rows };
}

/**
 * After a failed handoff, reads which side is in charge from the databases
 * themselves (the commit's reply may have been lost) and closes a target that a
 * hand-back had already opened. Uses fresh connections.
 */
export async function settle(source: Sql, target: Sql, reopened: boolean) {
  const fenced = (await appSchema(source)) !== "public";
  if (!fenced && reopened && (await appSchema(target)) === "public") {
    await target.unsafe(`alter schema public rename to ${MOVED_SCHEMA}`);
  }
  return fenced ? ("target" as const) : ("source" as const);
}

async function main() {
  const [command, ...flags] = process.argv.slice(2);
  const { MOVE_SOURCE_URL: from, MOVE_TARGET_URL: to } = process.env;
  if (!from || !to) throw new Error("set MOVE_SOURCE_URL and MOVE_TARGET_URL");
  const open = () => [connectForMove(from), connectForMove(to)] as const;
  let [source, target] = open();
  const tables = await loadTables(source);
  if (command === "status") {
    const [a, b] = [await appSchema(source), await appSchema(target)];
    const [x, y] = await Promise.all([
      hashTables(source, tables, a),
      hashTables(target, tables, b),
    ]);
    const behind = [...differing(x, y)];
    console.log(JSON.stringify({ source: a, target: b, tables: tables.length, behind }));
  } else if (command === "pass") {
    const t0 = performance.now();
    const rows = await pass(source, target, tables);
    console.log(JSON.stringify({ rows, ms: Math.round(performance.now() - t0) }));
  } else if (command === "handoff") {
    const host = new URL(to).hostname;
    if (!flags.includes(`--confirm=${host}`))
      throw new Error("--confirm must name the target host");
    for (let attempt = 1; attempt <= 5; attempt++) {
      await pass(source, target, tables);
      try {
        const { holdMs, rows } = await handoff(source, target, tables);
        console.log(JSON.stringify({ moved: true, attempt, holdMs: Math.round(holdMs), rows }));
        break;
      } catch (error) {
        const { message, reopened } = error as Error & { reopened?: boolean };
        await Promise.allSettled([source.end({ timeout: 0 }), target.end({ timeout: 0 })]);
        [source, target] = open();
        const inCharge = await settle(source, target, Boolean(reopened));
        console.log(JSON.stringify({ moved: inCharge === "target", attempt, message }));
        if (inCharge === "target") break;
        if (attempt === 5) process.exitCode = 1;
      }
    }
  } else throw new Error("command: status | pass | handoff");
  await Promise.all([source.end(), target.end()]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error("db-move failed:", error instanceof Error ? error.message : "unknown error");
    process.exit(1);
  });
}
