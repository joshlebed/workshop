import { afterEach, describe, expect, it } from "vitest";
import { createTestDb, openTestDbCount, type TestDb } from "./createTestDb.js";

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
});
