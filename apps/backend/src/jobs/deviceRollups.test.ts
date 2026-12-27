import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadHardware } from "../lib/adminHardware.js";
import { resetConfigForTesting } from "../lib/config.js";
import { createTestDb, type TestDb } from "../test/createTestDb.js";

let testDb: TestDb;
vi.mock("../db/client.js", () => ({ getDb: () => testDb.db }));

import { runDeviceRollupJob, toDeviceDayRows } from "./deviceRollups.js";

const userA = "00000000-0000-4000-8000-000000000701";
const userB = "00000000-0000-4000-8000-000000000702";
const deleted = "00000000-0000-4000-8000-000000000799";

const line = (over: Record<string, string> = {}) => ({
  day: "2026-12-23 00:00:00.000",
  last_seen: "2026-12-23 10:00:00.000",
  user_id: userA,
  plat: "ios",
  model_id: "iPhone17,3",
  model: "iPhone 16",
  ...over,
});
const stored = () =>
  testDb.rows<{ user_id: string; day: string; model_id: string; model: string; seen: string }>(
    `SELECT user_id, day::text, model_id, model, to_char(last_seen_at AT TIME ZONE 'UTC', 'HH24:MI') AS seen
     FROM highscore_device_days ORDER BY user_id, day, model_id`,
  );

describe("device rollups job", () => {
  beforeAll(async () => {
    process.env.STAGE = "local";
    process.env.DATABASE_URL = "postgres://test";
    process.env.SESSION_SECRET = "x".repeat(32);
    resetConfigForTesting();
    testDb = await createTestDb();
  }, 60_000);
  afterAll(() => testDb?.close());
  beforeEach(async () => {
    await testDb.rows("DELETE FROM users");
    await testDb.rows(
      "INSERT INTO users (id, email) VALUES ($1, 'a@example.com'), ($2, 'b@example.com')",
      [userA, userB],
    );
  });

  it("keeps one row per account, day, platform and model, on its newest name", () => {
    const rows = toDeviceDayRows([
      line({ model: "iPhone17,3", last_seen: "2026-12-23 09:00:00.000" }),
      line(),
      line({ plat: "web", model_id: "", model: "" }),
      line({ last_seen: "garbage" }),
      line({ user_id: "" }),
    ]);
    expect(rows.map((r) => [r.platform, r.modelId, r.model])).toEqual([
      ["ios", "iPhone17,3", "iPhone 16"],
      ["web", "", ""],
    ]);
  });

  it("backfills from the start of collection, then resumes before the newest request", async () => {
    const query = vi.fn(async () => [line()]);
    await runDeviceRollupJob({ now: new Date("2026-12-23T12:00:00Z"), query });
    expect(query).toHaveBeenLastCalledWith({
      start: new Date("2026-12-22T00:00:00Z"),
      end: new Date("2026-12-23T12:00:00Z"),
    });

    query.mockResolvedValueOnce([
      line({ last_seen: "2026-12-23 11:30:00.000" }),
      line({ user_id: userB, last_seen: "2026-12-23 11:00:00.000" }),
    ]);
    await runDeviceRollupJob({ now: new Date("2026-12-23T18:00:00Z"), query });
    expect(query).toHaveBeenLastCalledWith({
      start: new Date("2026-12-23T02:00:00Z"),
      end: new Date("2026-12-23T18:00:00Z"),
    });
    expect((await stored()).map((r) => [r.user_id, r.seen])).toEqual([
      [userA, "11:30"],
      [userB, "11:00"],
    ]);

    // An older reading of the same day never moves a row backwards.
    query.mockResolvedValueOnce([line({ last_seen: "2026-12-23 08:00:00.000" })]);
    await runDeviceRollupJob({ now: new Date("2026-12-23T18:00:00Z"), query });
    expect((await stored())[0]?.seen).toBe("11:30");
  });

  it("skips deleted accounts and removes the rows of one deleted later", async () => {
    const query = async () => [line(), line({ user_id: deleted })];
    const result = await runDeviceRollupJob({ now: new Date("2026-12-23T12:00:00Z"), query });
    expect(result.rows).toBe(1);
    await testDb.rows("DELETE FROM users WHERE id = $1", [userA]);
    expect(await stored()).toEqual([]);
  });

  it("prunes rows older than a year", async () => {
    await runDeviceRollupJob({
      now: new Date("2026-12-23T12:00:00Z"),
      query: async () => [line()],
    });
    await runDeviceRollupJob({ now: new Date("2027-12-25T12:00:00Z"), query: async () => [] });
    expect(await stored()).toEqual([]);
  });

  it("stores nothing from a cut-off result", async () => {
    const query = async () => Array.from({ length: 10_000 }, () => line());
    await expect(
      runDeviceRollupJob({ now: new Date("2026-12-23T12:00:00Z"), query }),
    ).rejects.toThrow("result limit");
    expect(await stored()).toEqual([]);
  });

  it("limits the chart to the range and says what it covers", async () => {
    await runDeviceRollupJob({
      now: new Date("2026-12-24T12:00:00Z"),
      query: async () => [
        line({ model_id: "iPhone12,1", model: "iPhone 11" }),
        line({ last_seen: "2026-12-24 10:00:00.000" }),
        line({ user_id: userB, plat: "web", model_id: "", model: "" }),
      ],
    });
    expect(await loadHardware(testDb.db as never, "2026-11-25")).toMatchObject({
      since: "2026-12-23",
      through: "2026-12-24T10:00:00.000Z",
      accounts: 2,
      reported: 1,
      multiModel: 1,
      models: [
        { label: "iPhone 11", accounts: 1, latestAccounts: 0 },
        { label: "iPhone 16", accounts: 1, latestAccounts: 1 },
      ],
      unreported: [{ platform: "web", accounts: 1 }],
    });
    expect(await loadHardware(testDb.db as never, "2026-12-24")).toMatchObject({
      since: "2026-12-24",
      accounts: 1,
      multiModel: 0,
    });
    expect(await loadHardware(testDb.db as never, "2026-12-25")).toBeNull();
  });
});
