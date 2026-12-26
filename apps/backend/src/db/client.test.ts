import { createServer, type Socket } from "node:net";
import { is } from "drizzle-orm";
import { getTableConfig, PgArray, PgTable } from "drizzle-orm/pg-core";
import { afterEach, expect, it } from "vitest";
import { connect } from "./client.js";
import { takeDbBytes } from "./egress.js";
import * as schema from "./schema.js";

// Behind Supabase's transaction-mode pooler, pipelined queries can come back
// with another query's rows. This fake server never answers a select, so any
// second one arriving was pipelined. Also covers patches/postgres.patch: with
// stock postgres-js, `max_pipeline: 0` breaks `begin`.

let close = () => {};
afterEach(() => close());

/** CommandComplete followed by ReadyForQuery with the transaction status. */
function completed(tag: string, status: "I" | "T") {
  const complete = Buffer.concat([Buffer.from([0x43, 0, 0, 0, 0]), Buffer.from(`${tag}\0`)]);
  complete.writeInt32BE(complete.length - 1, 1);
  return Buffer.concat([complete, Buffer.from([0x5a, 0, 0, 0, 5]), Buffer.from(status)]);
}

async function silentPostgres() {
  const queries: string[] = [];
  const sent: string[] = [];
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    let started = false;
    socket.on("data", (data) => {
      if (!started) {
        started = true;
        // AuthenticationOk, then ReadyForQuery (idle).
        socket.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49]));
        return;
      }
      const text = data.toString("latin1");
      sent.push(text);
      queries.push(...(text.match(/select \d|begin|commit/gi) ?? []));
      if (/begin/i.test(text)) socket.write(completed("BEGIN", "T"));
      if (/commit/i.test(text)) socket.write(completed("COMMIT", "I"));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  close = () => {
    for (const s of sockets) s.destroy();
    server.close();
  };
  return { url: `postgres://u:p@127.0.0.1:${port}/db`, queries, sent };
}

it("never sends a second query before the first is answered", async () => {
  const { url, queries } = await silentPostgres();
  const sql = connect(url);
  const pending = [1, 2, 3].map((n) => Promise.resolve(sql.unsafe(`select ${n}`)).catch(() => {}));
  await expect.poll(() => queries.length).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(queries).toHaveLength(1);
  close();
  await sql.end({ timeout: 0 });
  await Promise.all(pending);
});

it("runs a transaction with pipelining off", async () => {
  const { url, queries } = await silentPostgres();
  const sql = connect(url);
  expect(await sql.begin(async () => "done")).toBe("done");
  expect(queries.map((q) => q.toLowerCase())).toEqual(["begin", "commit"]);
  close();
  await sql.end({ timeout: 0 });
});

it("counts each byte the database sends once, across connections", async () => {
  takeDbBytes();
  // AuthenticationOk + ReadyForQuery (15), then BEGIN (17) and COMMIT (18).
  for (let i = 0; i < 2; i++) {
    const { url } = await silentPostgres();
    const sql = connect(url);
    await sql.begin(async () => "done");
    await sql.end({ timeout: 0 });
    close();
  }
  expect(takeDbBytes()).toBe(2 * (15 + 17 + 18));
  expect(takeDbBytes()).toBe(0);
});

it("still reports a refused connection by address", async () => {
  const { url } = await silentPostgres();
  close();
  const sql = connect(url);
  await expect(sql.unsafe("select 1")).rejects.toMatchObject({ code: "ECONNREFUSED" });
  await sql.end({ timeout: 0 });
});

it("sends nothing of its own when it connects", async () => {
  const { url, sent } = await silentPostgres();
  const sql = connect(url);
  await sql.begin(async () => "done");
  expect(sent.join("")).not.toContain("pg_type");
  expect(sent).toHaveLength(2);
  close();
  await sql.end({ timeout: 0 });
});

it("reads the arrays Postgres prints", () => {
  const { parsers } = connect("postgres://u:p@127.0.0.1:1/db").options;
  // Left: `select <array>::text` on Postgres 17.
  const printed: Record<string, string[]> = {
    "{}": [],
    "{ios}": ["ios"],
    "{android,ios}": ["android", "ios"],
    '{"date night","a,b",""}': ["date night", "a,b", ""],
    '{"say \\"hi\\"","back\\\\slash","{curly}"}': ['say "hi"', "back\\slash", "{curly}"],
    '{"two\nlines",🎉,"NULL"}': ["two\nlines", "🎉", "NULL"],
  };
  for (const [text, values] of Object.entries(printed)) {
    expect(parsers[1009]?.(text), text).toEqual(values);
  }
  const id = "0b9ce4c4-3c1c-4d0e-9c55-0f5b1c2f9a11";
  expect(parsers[2951]?.(`{${id},${id}}`)).toEqual([id, id]);
});

// `ARRAY_TYPES` in client.ts lists these by hand.
it("stores only the array types the client can read", () => {
  const types = (Object.values(schema) as unknown[])
    .filter((table): table is PgTable => is(table, PgTable))
    .flatMap((table) => getTableConfig(table).columns)
    .filter((column) => is(column, PgArray))
    .map((column) => column.getSQLType());
  expect(new Set(types)).toEqual(new Set(["text[]"]));
});
