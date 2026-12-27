import { randomUUID } from "node:crypto";
import type { GamesResponse } from "@workshop/shared/games";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { signSession } from "../../lib/session.js";
import { createTestDb, type TestDb } from "../../test/createTestDb.js";
import { gameRoutes } from "./games.js";

let db: TestDb;
vi.mock("../../db/client.js", () => ({ getDb: () => db.db }));
beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);
  db = await createTestDb();
}, 60000);
afterAll(() => db?.close());

const periodKey = new Date().toISOString().slice(0, 10);
const day = { periodKey, offsetMinutes: 0 };

function request(user: string, path: string, body?: object, method = body ? "POST" : "GET") {
  return gameRoutes.request(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${signSession(user)}` },
    ...(body && { body: JSON.stringify(body) }),
  });
}
async function home(user: string) {
  const r = await request(user, `/?period=${periodKey}`);
  expect(r.status).toBe(200);
  return (await r.json()) as GamesResponse;
}
async function setup() {
  const maya = randomUUID(),
    alex = randomUUID(),
    sam = randomUUID();
  await db.rows("INSERT INTO users(id,display_name) VALUES ($1,'Maya'),($2,'Alex'),($3,'Sam')", [
    maya,
    alex,
    sam,
  ]);
  for (const id of [alex, sam])
    await db.rows("INSERT INTO friendships(user_low,user_high) VALUES ($1,$2)", [maya, id].sort());
  const [game] = await db.rows<{ id: string }>("SELECT id FROM games LIMIT 1");
  if (!game) throw Error("No catalog");
  const url = `/${game.id}/scores`;
  const [score] = await db.rows<{ updated_at: Date }>(
    `INSERT INTO game_scores(user_id,game_id,period_key,score_value,score_raw,score_source,parse_status,note,pick_is_example,pick_adjusted)
    VALUES ($1,$2,$3,42,'Our result 42','picked','score','Just mine',true,true) RETURNING updated_at`,
    [maya, game.id, periodKey],
  );
  const send = (recipientId = alex, other = {}) =>
    request(maya, `/${game.id}/score-invites`, {
      ...day,
      recipientId,
      updatedAt: score?.updated_at,
      ...other,
    });
  const answer = (id: string, accept = true, user = alex, other = {}) =>
    request(user, `/score-invites/${id}/answer`, { ...day, accept, scoreValue: 42, ...other });
  async function invite(id = alex) {
    expect((await send(id)).status).toBe(200);
    const pending = (await home(id)).scoreInvite;
    if (!pending) throw Error("Missing invite");
    return pending.id;
  }
  return { maya, alex, sam, send, answer, invite, url, game };
}
it("copies a reading once, gives each person a play, limits credit to mutual friends and leaves notes separate", async () => {
  const { maya, alex, sam, answer, invite, url, game } = await setup();
  const id = await invite();
  expect((await home(alex)).games).toEqual([]);
  expect(await invite()).toBe(id);
  expect((await answer(id, true, sam)).status).toBe(404);
  expect((await answer(id, true, alex, { scoreValue: 99 })).status).toBe(409);
  expect((await answer(id)).status).toBe(200);
  expect((await answer(id)).status).toBe(200);
  const list = await home(alex);
  expect(list.scoreInvite).toBeUndefined();
  expect(list.games[0]?.standings).toMatchObject({ viewerHasPlayed: true, viewerStreak: 1 });
  expect(list.games[0]?.standings.entries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        userId: alex,
        rank: 1,
        scoreValue: 42,
        note: null,
        playedWith: [{ userId: maya, displayName: "Maya" }],
      }),
      expect.objectContaining({
        userId: maya,
        rank: 1,
        note: "Just mine",
        playedWith: [{ userId: alex, displayName: "Alex" }],
      }),
    ]),
  );
  expect(
    await db.rows(
      "SELECT entry_source,pick_adjusted,pick_is_example FROM game_scores WHERE user_id=$1",
      [alex],
    ),
  ).toEqual([{ entry_source: "crosspost", pick_adjusted: true, pick_is_example: false }]);
  const outsider = await request(sam, `/${game.id}/leaderboard?period=${periodKey}`);
  expect(await outsider.text()).toContain('"playedWith":[]');
  expect((await answer(await invite(sam), true, sam)).status).toBe(200);
  expect(JSON.stringify(await home(alex))).not.toContain(sam);
  expect((await request(maya, `${url}/${periodKey}`, undefined, "DELETE")).status).toBe(200);
  expect((await home(alex)).games[0]?.standings.entries[0]?.scoreValue).toBe(42);
});
it("rejects self, strangers, stale days and blocked pairs even when a friendship remains", async () => {
  const { maya, alex, invite, answer, send } = await setup();
  expect((await send(maya)).status).toBe(400);
  expect((await send(randomUUID())).status).toBe(409);
  expect((await send(alex, { periodKey: "2001-01-01" })).status).toBe(400);
  const id = await invite();
  await db.rows("INSERT INTO user_blocks(blocker_id,blocked_id) VALUES ($1,$2)", [alex, maya]);
  expect((await home(alex)).scoreInvite).toBeUndefined();
  expect((await answer(id)).status).toBe(404);
  expect((await send()).status).toBe(409);
});
it("keeps declines final and never replaces a competing post", async () => {
  const { alex, sam, invite, answer, url, send } = await setup();
  const id = await invite();
  expect((await answer(id, false)).status).toBe(200);
  expect((await answer(id)).status).toBe(409);
  expect((await home(alex)).scoreInvite).toBeUndefined();
  const pending = await invite(sam);
  expect((await request(sam, url, { periodKey, scoreRaw: "Mine 10" }, "PUT")).status).toBe(200);
  expect((await send(sam)).status).toBe(409);
  expect((await answer(pending, true, sam)).status).toBe(409);
  expect(
    (await home(sam)).games[0]?.standings.entries.find((e) => e.userId === sam)?.scoreRaw,
  ).toBe("Mine 10");
});
it("invalidates an invite when the source is replaced", async () => {
  const { maya, alex, invite, answer, url } = await setup();
  const id = await invite();
  expect((await request(maya, url, { periodKey, scoreRaw: "New result 10" }, "PUT")).status).toBe(
    200,
  );
  expect((await home(alex)).scoreInvite).toBeUndefined();
  expect((await answer(id)).status).toBe(404);
});

it("leaves credit on a note edit, removes names after a clear and cannot replay a cleared copy", async () => {
  const { maya, alex, invite, answer, url } = await setup();
  const id = await invite();
  expect((await answer(id)).status).toBe(200);
  expect(
    (await request(alex, `${url}/${periodKey}/note`, { note: "Our best" }, "PUT")).status,
  ).toBe(200);
  const entry = (await home(alex)).games[0]?.standings.entries.find((e) => e.userId === alex);
  expect(entry).toMatchObject({ note: "Our best", playedWith: [{ userId: maya }] });
  expect((await request(alex, `${url}/${periodKey}`, undefined, "DELETE")).status).toBe(200);
  expect((await answer(id)).status).toBe(409);
  expect((await home(alex)).games[0]?.standings.viewerHasPlayed).toBe(false);
});

it("withdraws an unanswered invitation when the friendship ends", async () => {
  const { maya, alex, invite, answer } = await setup();
  const id = await invite();
  await db.rows("DELETE FROM friendships WHERE user_low=$1 AND user_high=$2", [maya, alex].sort());
  expect((await home(alex)).scoreInvite).toBeUndefined();
  expect((await answer(id)).status).toBe(404);
});
