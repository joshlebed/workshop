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
function invitation(list: GamesResponse) {
  return [...list.games, ...(list.invitedGames ?? [])]
    .flatMap((g) => g.standings.entries)
    .find((e) => e.inviteId)?.inviteId;
}
async function setup(multiple = false) {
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
  const post = (recipientIds = [alex], other = {}) =>
    request(
      maya,
      url,
      {
        periodKey,
        scoreRaw: "Our result 42",
        note: "Just mine",
        invitations: { recipientIds, offsetMinutes: 0 },
        ...other,
      },
      "PUT",
    );
  expect((await post(multiple ? [alex, sam] : [alex])).status).toBe(200);
  // Exercise copying a stored pick independently of the catalog parser.
  await db.rows(
    `UPDATE game_scores SET score_value=42,score_source='picked',parse_status='score',
    pick_is_example=true,pick_adjusted=true WHERE user_id=$1`,
    [maya],
  );
  const answer = (id: string, accept = true, user = alex, other = {}) =>
    request(user, `/score-invites/${id}/answer`, { ...day, accept, scoreValue: 42, ...other });
  async function invite(id = alex) {
    const pending = invitation(await home(id));
    if (!pending) throw Error("Missing invite");
    return pending;
  }
  return { maya, alex, sam, post, answer, invite, url, game };
}
it("copies a reading once, gives each person a play, credits every teammate and leaves notes separate", async () => {
  const { maya, alex, sam, answer, invite, url, game } = await setup(true);
  const id = await invite();
  const before = await home(alex);
  expect(before.games).toEqual([]);
  expect(before.invitedGames).toMatchObject([
    {
      gameId: game.id,
      standings: {
        viewerHasPlayed: false,
        entries: [{ userId: maya, rank: 1, inviteId: id, scoreValue: 42 }],
      },
    },
  ]);
  expect(await invite()).toBe(id);
  expect((await answer(id, true, sam)).status).toBe(404);
  expect((await answer(id, true, alex, { scoreValue: 99 })).status).toBe(409);
  expect((await answer(id)).status).toBe(200);
  expect((await answer(id)).status).toBe(200);
  const list = await home(alex);
  expect(invitation(list)).toBeUndefined();
  expect(list.invitedGames).toBeUndefined();
  expect(list.games[0]?.standings).toMatchObject({ viewerHasPlayed: true, viewerStreak: 1 });
  expect(list.games[0]?.standings.entries).toMatchObject([
    {
      userId: alex,
      rank: 1,
      scoreValue: 42,
      note: null,
      playedWith: [{ userId: maya, displayName: "Maya", thread: { note: "Just mine" } }],
    },
  ]);
  expect(
    await db.rows(
      "SELECT entry_source,pick_adjusted,pick_is_example FROM game_scores WHERE user_id=$1",
      [alex],
    ),
  ).toEqual([{ entry_source: "crosspost", pick_adjusted: true, pick_is_example: false }]);
  const outsider = await request(sam, `/${game.id}/leaderboard?period=${periodKey}`);
  expect(await outsider.json()).toMatchObject({
    entries: [{ userId: maya, playedWith: [{ userId: alex, displayName: "Alex" }] }],
  });
  expect((await answer(await invite(sam), true, sam)).status).toBe(200);
  expect((await home(alex)).games[0]?.standings.entries[0]?.playedWith).toContainEqual({
    userId: sam,
    displayName: "Sam",
  });
  expect((await request(maya, `${url}/${periodKey}`, undefined, "DELETE")).status).toBe(200);
  expect((await home(alex)).games[0]?.standings.entries[0]?.scoreValue).toBe(42);
});
it("only creates invitations during posting, filters unavailable friends and keeps pending names private", async () => {
  const { maya, alex, sam, game, url, post, answer, invite } = await setup();
  expect(
    (await request(maya, `/${game.id}/score-invites`, { ...day, recipientId: sam })).status,
  ).toBe(404);
  expect((await post([alex], { periodKey: "2001-01-01" })).status).toBe(400);
  const stranger = randomUUID();
  await db.rows("INSERT INTO users(id,display_name) VALUES ($1,'Lee')", [stranger]);
  expect((await post([maya, stranger, alex, alex])).status).toBe(200);
  const sender = (await home(maya)).games[0]?.standings.entries;
  expect(sender).toMatchObject([
    { userId: maya, pendingInvites: [{ userId: alex, displayName: "Alex" }] },
  ]);
  expect(sender?.[0]?.playedWith).toBeUndefined();
  expect(invitation(await home(stranger))).toBeUndefined();
  const id = await invite();
  expect(invitation(await home(maya))).toBeUndefined();
  for (const viewer of [alex, sam]) {
    const r = await request(viewer, `/${game.id}/leaderboard?period=${periodKey}`);
    const board = (await r.json()) as { entries: object[] };
    expect(board.entries).toMatchObject([{ userId: maya }]);
    expect(board.entries[0]).not.toHaveProperty("pendingInvites");
    expect(board.entries[0]).not.toHaveProperty("playedWith");
    if (viewer === alex) expect(board.entries[0]).toHaveProperty("inviteId", id);
    else expect(board.entries[0]).not.toHaveProperty("inviteId");
  }
  // A lost response can replay the score but cannot start another collaboration.
  expect((await post([sam], { expectedUpdatedAt: null })).status).toBe(200);
  expect(invitation(await home(sam))).toBeUndefined();
  expect(await invite()).toBe(id);
  await db.rows("INSERT INTO user_blocks(blocker_id,blocked_id) VALUES ($1,$2)", [alex, maya]);
  expect(invitation(await home(alex))).toBeUndefined();
  expect((await answer(id)).status).toBe(404);
  expect((await post()).status).toBe(200);
  expect((await home(maya)).games[0]?.standings.entries[0]).not.toHaveProperty("pendingInvites");
  expect((await request(maya, url, { periodKey, scoreRaw: "Solo" }, "PUT")).status).toBe(200);
});
it("keeps declines final and never replaces a competing post", async () => {
  const { maya, alex, sam, invite, answer, url, post } = await setup(true);
  const id = await invite();
  expect((await answer(id, false)).status).toBe(200);
  expect((await answer(id)).status).toBe(409);
  expect(invitation(await home(alex))).toBeUndefined();
  const pending = await invite(sam);
  expect((await request(sam, url, { periodKey, scoreRaw: "Mine 10" }, "PUT")).status).toBe(200);
  expect((await home(maya)).games[0]?.standings.entries[0]?.pendingInvites).toBeUndefined();
  expect((await answer(pending, true, sam)).status).toBe(409);
  expect((await post([sam])).status).toBe(200);
  expect(invitation(await home(sam))).toBeUndefined();
  expect(
    (await home(sam)).games[0]?.standings.entries.find((e) => e.userId === sam)?.scoreRaw,
  ).toBe("Mine 10");
});
it("marks each inviter at their own rank in an existing game and removes only the answered invite", async () => {
  const { maya, alex, sam, game, url, answer, invite } = await setup();
  const original = await invite();
  await db.rows("INSERT INTO user_games(user_id,game_id) VALUES ($1,$2)", [alex, game.id]);
  await db.rows("INSERT INTO friendships(user_low,user_high) VALUES ($1,$2)", [alex, sam].sort());
  expect(
    (
      await request(
        sam,
        url,
        {
          periodKey,
          scoreRaw: "Second result 11",
          invitations: { recipientIds: [alex], offsetMinutes: 0 },
        },
        "PUT",
      )
    ).status,
  ).toBe(200);
  const before = await home(alex);
  expect(before.invitedGames).toBeUndefined();
  const entries = before.games[0]?.standings.entries;
  expect(entries).toHaveLength(2);
  expect(entries?.find((e) => e.userId === maya)?.inviteId).toBe(original);
  const second = entries?.find((e) => e.userId === sam)?.inviteId;
  expect(second).toBeTruthy();
  expect((await answer(original, false)).status).toBe(200);
  const after = (await home(alex)).games[0]?.standings.entries;
  expect(after).toEqual(
    entries?.map((e) => (e.userId === maya ? { ...e, inviteId: undefined } : e)),
  );
  expect(invitation(await home(alex))).toBe(second);
});
it("invalidates an invite when the source is replaced", async () => {
  const { maya, alex, invite, answer, url } = await setup();
  const id = await invite();
  expect((await request(maya, url, { periodKey, scoreRaw: "New result 10" }, "PUT")).status).toBe(
    200,
  );
  expect(invitation(await home(alex))).toBeUndefined();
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
  expect(invitation(await home(alex))).toBeUndefined();
  expect((await answer(id)).status).toBe(404);
});

it("shows one rank to mutuals and both names to either side without sharing private notes", async () => {
  const { maya, alex, sam, game, answer, invite, url } = await setup();
  const id = await invite();
  expect((await answer(id)).status).toBe(200);
  expect(
    (await request(alex, `${url}/${periodKey}/note`, { note: "Alex only" }, "PUT")).status,
  ).toBe(200);
  const lee = randomUUID();
  await db.rows("INSERT INTO users(id,display_name) VALUES ($1,'Lee')", [lee]);
  await db.rows("INSERT INTO friendships(user_low,user_high) VALUES ($1,$2)", [lee, alex].sort());
  const board = async (user: string) => {
    const r = await request(user, `/${game.id}/leaderboard?period=${periodKey}`);
    expect(r.status).toBe(200);
    return await r.json();
  };
  const fromMaya = await board(sam);
  expect(fromMaya).toMatchObject({
    entries: [
      { userId: maya, note: "Just mine", playedWith: [{ userId: alex, displayName: "Alex" }] },
    ],
  });
  expect(JSON.stringify(fromMaya)).not.toContain("Alex only");
  const fromAlex = await board(lee);
  expect(fromAlex).toMatchObject({
    entries: [
      { userId: alex, note: "Alex only", playedWith: [{ userId: maya, displayName: "Maya" }] },
    ],
  });
  expect(JSON.stringify(fromAlex)).not.toContain("Just mine");

  await db.rows("INSERT INTO friendships(user_low,user_high) VALUES ($1,$2)", [sam, alex].sort());
  await db.rows("UPDATE games SET score_direction='asc' WHERE id=$1", [game.id]);
  await db.rows(
    "INSERT INTO game_scores(user_id,game_id,period_key,score_value,score_raw) VALUES ($1,$2,$3,50,'50')",
    [sam, game.id, periodKey],
  );
  expect(await board(sam)).toMatchObject({
    entries: [
      { rank: 1, userId: maya, playedWith: [{ userId: alex, thread: { note: "Alex only" } }] },
      { rank: 2, userId: sam },
    ],
  });
  // Either direction must remove the blocked author from both the byline and thread list.
  for (const [a, b] of [
    [sam, alex],
    [maya, lee],
  ]) {
    await db.rows("INSERT INTO user_blocks(blocker_id,blocked_id) VALUES ($1,$2)", [a, b]);
  }
  expect(JSON.stringify(await board(sam))).not.toContain(alex);
  expect(JSON.stringify(await board(lee))).not.toContain(maya);
});
