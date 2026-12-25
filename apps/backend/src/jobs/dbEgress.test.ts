import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "../lib/config.js";
import type { DbClient } from "../lib/sql.js";
import { createTestDb, type TestDb } from "../test/createTestDb.js";
import { evaluateEgress, runDbEgressJob } from "./dbEgress.js";

const GB = 1_000_000_000;
const DAY_MS = 86_400_000;
const now = new Date("2027-01-20T12:05:00Z");

let testDb: TestDb;
beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://localhost/unused";
  process.env.SESSION_SECRET = "a".repeat(32);
  process.env.LOG_LEVEL = "error";
  resetConfigForTesting();
  testDb = await createTestDb();
}, 60_000);
afterAll(() => testDb?.close());
beforeEach(() => testDb.rows("delete from ops_alert_marks"));

/** Logged bytes for the 30-day and 7-day windows; backups add 0.3 GB to each 30 days. */
function run(monthGb: number, weekGb: number, delivered = true, at = now) {
  const notify = vi.fn(async (_content: string) => delivered);
  const result = runDbEgressJob({
    now: at,
    db: testDb.db as unknown as DbClient,
    notify,
    query: async ({ start, end }) =>
      (end.getTime() - start.getTime() > 7 * DAY_MS ? monthGb : weekGb) * GB,
  });
  return { result, notify };
}

it("picks the highest level reached", () => {
  const level = (used: number, pace: number) =>
    evaluateEgress({ usedBytes: used * GB, paceBytes: pace * GB });
  expect([level(3.4, 4.9), level(1, 5), level(3.5, 1), level(4.5, 9)]).toEqual([
    null,
    "pace",
    "70",
    "90",
  ]);
});

it("counts backups and stays quiet under the limits", async () => {
  const { result, notify } = run(2, 0.7);
  expect(await result).toMatchObject({ usedBytes: 2.3 * GB, level: null, alerted: false });
  expect((await result).paceBytes).toBeCloseTo(3.3 * GB, -3);
  expect(notify).not.toHaveBeenCalled();
});

it("alerts once per level per month, and again at a higher one", async () => {
  const first = run(2, 1.2);
  expect(await first.result).toMatchObject({ level: "pace", alerted: true });
  expect(first.notify.mock.calls[0]?.[0]).toContain(
    "2.3 GB in the last 30 days**, on pace for 5.4 GB",
  );
  expect(await run(2, 1.2).result).toMatchObject({ level: "pace", alerted: false });
  expect(await run(4.5, 1.2).result).toMatchObject({ level: "90", alerted: true });
  expect(await run(3.5, 1.2).result).toMatchObject({ level: "70", alerted: false });
  const nextMonth = new Date(now.getTime() + 20 * DAY_MS);
  expect(await run(3.5, 1.2, true, nextMonth).result).toMatchObject({ alerted: true });
});

it("tries again tomorrow when Discord refuses the alert", async () => {
  await expect(run(4.5, 1, false).result).rejects.toThrow("not delivered");
  expect(await run(4.5, 1).result).toMatchObject({ level: "90", alerted: true });
});
