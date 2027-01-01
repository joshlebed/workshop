import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestDb, openTestDbCount, snapshotPath, type TestDb } from "./createTestDb.js";

const identity = "00000000-0000-4000-8000-0000000000a1";

describe("createTestDb", () => {
  const opened: TestDb[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((db) => db.close()));
  });

  it("migrates a fresh database and closes it", async () => {
    const before = openTestDbCount();
    const testDb = await createTestDb();
    opened.push(testDb);
    expect(openTestDbCount()).toBe(before + 1);

    const tables = await testDb.rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'users'`,
    );
    expect(tables).toEqual([{ n: 1 }]);
    expect(testDb.db.$client).toBe(testDb.client);

    await testDb.close();
    await testDb.close();
    expect(testDb.client.closed).toBe(true);
    expect(openTestDbCount()).toBe(before);
  }, 60_000);

  it("gives parallel databases their own rows, so both can insert one identity", async () => {
    const [first, second] = await Promise.all([createTestDb(), createTestDb()]);
    opened.push(first, second);
    const insert = `INSERT INTO users (id, email, display_name) VALUES ($1, 'same@example.test', $2)`;
    await Promise.all([
      first.rows(insert, [identity, "First"]),
      second.rows(insert, [identity, "Second"]),
    ]);

    const read = `SELECT display_name FROM users WHERE id = $1`;
    expect(await first.rows(read, [identity])).toEqual([{ display_name: "First" }]);
    expect(await second.rows(read, [identity])).toEqual([{ display_name: "Second" }]);
  }, 60_000);

  it("closes the database when setup fails", async () => {
    const before = openTestDbCount();
    await expect(createTestDb({ migrationsFolder: "./no-such-migrations" })).rejects.toThrow();
    expect(openTestDbCount()).toBe(before);
  });

  it("loads the same schema and seed rows from the snapshot as from the migrations", async () => {
    opened.push(await createTestDb());
    // Another file's build may still be in flight; ours is done either way.
    await expect.poll(() => existsSync(snapshotPath()), { timeout: 30_000 }).toBe(true);
    const fromSnapshot = await createTestDb();
    const fromMigrations = await createTestDb({ migrationsFolder: "./drizzle" });
    opened.push(fromSnapshot, fromMigrations);

    const describeDb = async (testDb: TestDb) => {
      const tables = await testDb.rows<{ name: string }>(
        `SELECT format('%I.%I', table_schema, table_name) AS name FROM information_schema.tables
         WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`,
      );
      const counts = [];
      for (const { name } of tables) {
        const [row] = await testDb.rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${name}`);
        counts.push([name, row?.n]);
      }
      return {
        counts,
        columns: await testDb.rows(
          `SELECT table_name, column_name, data_type, is_nullable, column_default
           FROM information_schema.columns WHERE table_schema IN ('public', 'drizzle') ORDER BY 1, 2`,
        ),
        indexes: await testDb.rows(
          `SELECT indexdef FROM pg_indexes WHERE schemaname IN ('public', 'drizzle') ORDER BY 1`,
        ),
        constraints: await testDb.rows(
          `SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def
           FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`,
        ),
      };
    };
    const expected = await describeDb(fromMigrations);
    expect(expected.counts.length).toBeGreaterThan(10);
    expect(await describeDb(fromSnapshot)).toEqual(expected);
  }, 60_000);

  it("names a different snapshot after any change in the migrations folder", () => {
    const folder = mkdtempSync(join(tmpdir(), "workshop-drizzle-"));
    try {
      cpSync("./drizzle", folder, { recursive: true });
      const seen = [snapshotPath(folder)];
      expect(snapshotPath(folder)).toBe(seen[0]);
      writeFileSync(join(folder, "0000_edited.sql"), "select 1;");
      seen.push(snapshotPath(folder));
      writeFileSync(join(folder, "0000_edited.sql"), "select 2;");
      seen.push(snapshotPath(folder));
      writeFileSync(join(folder, "meta", "_journal.json"), "{}");
      seen.push(snapshotPath(folder));
      expect(new Set(seen).size).toBe(seen.length);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
