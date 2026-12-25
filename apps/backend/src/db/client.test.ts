import { createServer, type Socket } from "node:net";
import { afterEach, expect, it } from "vitest";
import { connect } from "./client.js";
import { takeDbBytes } from "./egress.js";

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
  return { url: `postgres://u:p@127.0.0.1:${port}/db?fetch_types=false`, queries };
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
