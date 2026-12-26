import { randomUUID } from "node:crypto";
import { computeGameStreak, shiftPeriodKey } from "@workshop/shared/games";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "../test/createTestDb.js";

let testDb: TestDb;
vi.mock("../db/client.js", () => ({ getDb: () => testDb.db }));
const { loadViewerStreaksByGame } = await import("./gameStandings.js");

beforeAll(async () => {
  testDb = await createTestDb();
}, 60_000);
afterAll(() => testDb?.close());

const TODAY = "2026-03-02";
const daysAgo = (...ns: number[]) => ns.map((n) => shiftPeriodKey(TODAY, -n));
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

async function addUser(): Promise<string> {
  const id = randomUUID();
  await testDb.rows("insert into users (id, email, display_name) values ($1, $2, 'P')", [
    id,
    `${id}@example.com`,
  ]);
  return id;
}

/** One game per history; returns the game ids in the same order. */
async function addHistories(userId: string, histories: string[][]): Promise<string[]> {
  const ids: string[] = [];
  for (const days of histories) {
    const id = randomUUID();
    ids.push(id);
    await testDb.rows(
      "insert into games (id, normalized_url, url, title) values ($1, $2, $2, 'G')",
      [id, `${id}.example.com`],
    );
    await testDb.rows(
      `insert into game_scores (game_id, user_id, period_key, score_raw)
       select $1::uuid, $2::uuid, day, '1' from unnest($3::text[]) as day`,
      [id, userId, days],
    );
  }
  return ids;
}

it("counts the run that ends today or yesterday, per game", async () => {
  const user = await addUser();
  const ids = await addHistories(user, [
    daysAgo(0, 1, 2), // across the end of February
    daysAgo(1, 2), // not played yet today
    daysAgo(2, 3), // lapsed
    daysAgo(0, 2, 3), // a gap yesterday
    daysAgo(1, 3, 4),
    daysAgo(-1, 0), // tomorrow, from a clock that is ahead
    [],
  ]);
  const streaks = await loadViewerStreaksByGame(user, ids, TODAY);
  expect(ids.map((id) => streaks.get(id))).toEqual([3, 2, undefined, 1, 1, 1, undefined]);
});

it("ignores other players and games that were not asked for", async () => {
  const [user, other] = [await addUser(), await addUser()];
  const [mine = "", unasked = ""] = await addHistories(user, [daysAgo(1), daysAgo(0, 1)]);
  await testDb.rows(
    "insert into game_scores (game_id, user_id, period_key, score_raw) values ($1, $2, $3, '1')",
    [mine, other, TODAY],
  );
  const streaks = await loadViewerStreaksByGame(user, [mine], TODAY);
  expect([...streaks]).toEqual([[mine, 1]]);
  expect(streaks.has(unasked)).toBe(false);
});

it("caps a longer run at the lookback window", async () => {
  const user = await addUser();
  const ids = await addHistories(user, [daysAgo(...range(0, 410)), daysAgo(...range(1, 410))]);
  const streaks = await loadViewerStreaksByGame(user, ids, TODAY);
  expect(ids.map((id) => streaks.get(id))).toEqual([401, 400]);
});

it("steps over stored keys that are not days", async () => {
  const user = await addUser();
  const ids = await addHistories(user, [
    ["2026-02-27", "2026-02-28", "2026-02-31", "2026-03-01", "2026-03-01x", "2026-03-02"],
    ["round:7", "2026-13-45"],
  ]);
  const streaks = await loadViewerStreaksByGame(user, ids, TODAY);
  expect(ids.map((id) => streaks.get(id))).toEqual([4, undefined]);
});

it.each(["round:7", "2026-02-31", "0000-00-00", "2026-3-2", "99999-01-01"])(
  "answers with no streaks for the period %s",
  async (period) => {
    const user = await addUser();
    const ids = await addHistories(user, [[period]]);
    expect((await loadViewerStreaksByGame(user, ids, period)).size).toBe(0);
  },
);

it("agrees with computeGameStreak on random histories", async () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const user = await addUser();
  const histories = range(1, 60).map(() => {
    const density = 0.4 + random() * 0.6;
    return daysAgo(...range(-2, 45).filter(() => random() < density));
  });
  const ids = await addHistories(user, histories);
  for (const today of [TODAY, ...daysAgo(1, 5, 20)]) {
    const streaks = await loadViewerStreaksByGame(user, ids, today);
    expect(ids.map((id) => streaks.get(id) ?? 0)).toEqual(
      histories.map((days) => computeGameStreak(days, today)),
    );
  }
});
