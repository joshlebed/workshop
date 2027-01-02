import { randomUUID } from "node:crypto";
import { type GamesResponse, MAX_SCORE_INVITEES } from "@workshop/shared/games";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { loadHeadToHead } from "../../lib/headToHead.js";
import { signSession } from "../../lib/session.js";
import { holdToGameContracts } from "../../test/contract.js";
import { createTestDb, type TestDb } from "../../test/createTestDb.js";
import { gameRoutes } from "./games.js";

holdToGameContracts(gameRoutes);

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
        invitations: { recipientIds, offsetMinutes: 0, shareNote: true },
        ...other,
      },
      "PUT",
    );
  expect((await post(multiple ? [alex, sam] : [alex])).status).toBe(200);
  // Exercise a stored pick independently of the catalog parser.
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

it("ranks invitees by shared results across games before game membership", async () => {
  const { maya, alex, sam, game, answer, invite } = await setup(true);
  const [other] = await db.rows<{ id: string }>("SELECT id FROM games WHERE id <> $1 LIMIT 1", [
    game.id,
  ]);
  if (!other) throw Error("Missing second game");
  await db.rows("INSERT INTO user_games (user_id, game_id) VALUES ($1,$2)", [alex, other.id]);
  const candidates = async (gameId?: string) => {
    const res = await request(
      maya,
      `/score-invite-candidates?periodKey=${periodKey}${gameId ? `&gameId=${gameId}` : ""}`,
    );
    expect(res.status).toBe(200);
    return ((await res.json()) as { id: string }[]).map((p) => p.id);
  };
  // Pending invitations don't count. Sam moves ahead despite not having the other game.
  expect(await candidates(other.id)).toEqual([alex, sam]);
  expect((await answer(await invite(sam), true, sam)).status).toBe(200);
  expect(await candidates(other.id)).toEqual([sam, alex]);
  expect(await candidates()).toEqual([sam, alex]);
  expect(await candidates(game.id)).toEqual([alex]);
  expect((await answer(await invite())).status).toBe(200);
  expect(await candidates(other.id)).toEqual([alex, sam]);

  // Sam posted an older shared result. Alex played separately that same day.
  await db.rows(
    `INSERT INTO game_scores (game_id,user_id,period_key,score_raw) VALUES
     ($1,$2,'2020-01-01','Shared'), ($1,$3,'2020-01-01','Solo')`,
    [game.id, sam, alex],
  );
  await db.rows(
    `INSERT INTO game_score_players (game_id,user_id,owner_id,period_key)
     VALUES ($1,$2,$3,'2020-01-01')`,
    [game.id, maya, sam],
  );
  expect(await candidates(other.id)).toEqual([sam, alex]);
  const menu = await request(maya, `/${other.id}/challenge-candidates?periodKey=${periodKey}`);
  expect(await menu.json()).toMatchObject({ withGame: [{ id: alex }], withoutGame: [{ id: sam }] });
});

it("credits each teammate once, sharing a single result, note and rank", async () => {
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
      userId: maya,
      rank: 1,
      scoreValue: 42,
      note: "Just mine",
      playedWith: [{ userId: alex, displayName: "Alex" }],
    },
  ]);
  expect(
    await db.rows("SELECT user_id FROM game_scores WHERE user_id IN ($1,$2)", [maya, alex]),
  ).toEqual([{ user_id: maya }]);
  expect(
    await db.rows("SELECT entry_source,owner_id FROM game_score_credits WHERE user_id=$1", [alex]),
  ).toEqual([{ entry_source: "crosspost", owner_id: maya }]);
  const comparison = await loadHeadToHead(maya, alex, "all", periodKey);
  expect(comparison.games).toMatchObject([
    {
      viewer: { plays: 1, averageScore: 42 },
      friend: { plays: 1, averageScore: 42 },
      ties: 0,
      days: [],
    },
  ]);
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
  expect((await home(alex)).games[0]?.standings).toMatchObject({
    entries: [],
    viewerHasPlayed: false,
    viewerStreak: 0,
  });
});
it("invites from a saved solo score without reposting, and preserves existing invites and credit", async () => {
  const { maya, alex, sam, invite, answer, url, post } = await setup();
  await request(maya, `${url}/${periodKey}`, undefined, "DELETE");
  expect((await post([], { invitations: undefined })).status).toBe(200);
  const snapshot = () =>
    db.rows("SELECT to_jsonb(s) - 'play_group' AS payload FROM game_scores s WHERE user_id=$1", [
      maya,
    ]);
  const before = await snapshot();
  const saved = (await home(maya)).games[0]?.standings.entries[0];
  const payload = { expectedUpdatedAt: saved?.updatedAt, offsetMinutes: 0, recipientIds: [alex] };
  const path = `${url}/${periodKey}/invitations`;
  expect((await request(maya, path, payload)).status).toBe(200);
  const first = await invite();
  expect((await request(maya, path, payload)).status).toBe(200);
  expect((await request(maya, path, { ...payload, recipientIds: [alex, sam, sam] })).status).toBe(
    200,
  );
  expect(await invite()).toBe(first);
  expect((await home(maya)).games[0]?.standings.entries).toMatchObject([
    {
      userId: maya,
      pendingInvites: [
        { userId: alex, invitedAt: expect.any(String) },
        { userId: sam, invitedAt: expect.any(String) },
      ],
    },
  ]);
  const second = await invite(sam);
  expect((await answer(first, true, alex, { scoreValue: saved?.scoreValue })).status).toBe(200);
  expect((await request(alex, path, { ...payload, recipientIds: [sam] })).status).toBe(404);
  expect(await invite(sam)).toBe(second);
  expect((await answer(second, false, sam)).status).toBe(200);
  expect((await request(maya, path, { ...payload, recipientIds: [sam] })).status).toBe(409);
  expect(invitation(await home(sam))).toBeUndefined();
  expect((await home(maya)).games[0]?.standings.entries).toMatchObject([
    { userId: maya, playedWith: [{ userId: alex }] },
  ]);
  expect(await snapshot()).toEqual(before);
});

it("requires today's current score and eligible friends when adding to an existing team", async () => {
  const { maya, alex, sam, url, invite, answer } = await setup();
  expect((await answer(await invite())).status).toBe(200);
  const path = `${url}/${periodKey}/invitations`;
  const saved = (await home(maya)).games[0]?.standings.entries[0];
  const payload = { expectedUpdatedAt: saved?.updatedAt, offsetMinutes: 0, recipientIds: [sam] };
  expect((await request(maya, `${url}/2001-01-01/invitations`, payload)).status).toBe(400);
  expect((await request(maya, path, { ...payload, expectedUpdatedAt: null })).status).toBe(400);
  expect(
    (await request(maya, path, { ...payload, expectedUpdatedAt: "2002-01-01T00:00:00.000Z" }))
      .status,
  ).toBe(409);
  for (const id of [randomUUID(), maya, alex]) {
    expect((await request(maya, path, { ...payload, recipientIds: [id, sam] })).status).toBe(409);
    expect(invitation(await home(sam))).toBeUndefined();
  }
  await db.rows("INSERT INTO user_blocks(blocker_id,blocked_id) VALUES ($1,$2)", [sam, maya]);
  expect((await request(maya, path, payload)).status).toBe(409);
  await db.rows("DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2", [sam, maya]);
  expect((await request(maya, path, payload)).status).toBe(200);
  expect((await answer(await invite(sam), true, sam)).status).toBe(200);
  const entries = (await home(maya)).games[0]?.standings.entries;
  expect(entries).toMatchObject([
    { userId: maya, scoreValue: 42, playedWith: [{ userId: alex }, { userId: sam }] },
  ]);
});

it("applies the invitation limit across multiple sends for the same score", async () => {
  const { maya, sam, url } = await setup();
  const entry = (await home(maya)).games[0]?.standings.entries[0];
  const path = `${url}/${periodKey}/invitations`;
  const add = (recipientIds: string[]) =>
    request(maya, path, { expectedUpdatedAt: entry?.updatedAt, offsetMinutes: 0, recipientIds });
  const friends = await db.rows<{ id: string }>(
    `
    WITH added AS (
      INSERT INTO users(id, display_name)
      SELECT gen_random_uuid(), 'Friend ' || n FROM generate_series(1,$2::int) n RETURNING id
    )
    INSERT INTO friendships(user_low,user_high)
      SELECT least(id,$1::uuid), greatest(id,$1::uuid) FROM added
      RETURNING CASE WHEN user_low=$1 THEN user_high ELSE user_low END AS id`,
    [maya, MAX_SCORE_INVITEES - 1],
  );
  expect((await add(friends.map((f) => f.id))).status).toBe(200);
  expect((await add([sam])).status).toBe(409);
  expect(invitation(await home(sam))).toBeUndefined();
  expect((await home(maya)).games[0]?.standings.entries[0]?.pendingInvites).toHaveLength(
    MAX_SCORE_INVITEES,
  );
});

it("filters unavailable friends and keeps pending names private", async () => {
  const { maya, alex, sam, game, url, post, answer, invite } = await setup();
  expect(
    (await request(maya, `/${game.id}/score-invites`, { ...day, recipientId: sam })).status,
  ).toBe(404);
  expect((await post([alex], { periodKey: "2001-01-01" })).status).toBe(400);
  const stranger = randomUUID();
  await db.rows("INSERT INTO users(id,display_name) VALUES ($1,'Lee')", [stranger]);
  await request(maya, `${url}/${periodKey}`, undefined, "DELETE");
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

it("only lets the owner edit, preserves credit on edits and allows a final leave", async () => {
  const { maya, alex, sam, invite, answer, url } = await setup();
  const id = await invite();
  expect((await answer(id)).status).toBe(200);
  const score = `${url}/${periodKey}`;
  const remove = (actor: string, who: string) =>
    request(actor, `${score}/${maya}/players/${who}`, undefined, "DELETE");
  expect((await remove(sam, alex)).status).toBe(404);
  expect((await remove(alex, maya)).status).toBe(404);
  expect((await remove(maya, maya)).status).toBe(404);
  expect((await request(alex, `${score}/note`, { note: "Oops" }, "PUT")).status).toBe(404);
  expect((await request(alex, url, { periodKey, scoreRaw: "Other 10" }, "PUT")).status).toBe(409);
  expect((await request(alex, score, undefined, "DELETE")).status).toBe(200);
  expect((await request(maya, `${score}/note`, { note: "Our best" }, "PUT")).status).toBe(200);
  expect((await home(alex)).games[0]?.standings.entries).toMatchObject([
    { userId: maya, note: "Our best", playedWith: [{ userId: alex }] },
  ]);
  expect(
    (
      await request(
        maya,
        url,
        {
          periodKey,
          scoreRaw: "Edited 55",
          invitations: { recipientIds: [sam], offsetMinutes: 0 },
        },
        "PUT",
      )
    ).status,
  ).toBe(200);
  expect(invitation(await home(sam))).toBeUndefined();
  expect((await home(alex)).games[0]?.standings.entries).toMatchObject([
    { userId: maya, scoreRaw: "Edited 55", playedWith: [{ userId: alex }] },
  ]);
  expect((await remove(alex, alex)).status).toBe(200);
  expect((await answer(id)).status).toBe(404);
  expect((await home(alex)).games[0]?.standings.viewerHasPlayed).toBe(false);
  expect((await request(alex, url, { periodKey, scoreRaw: "Mine 10" }, "PUT")).status).toBe(200);
});

it("allows the owner to remove a player without deleting the post or enabling a replay", async () => {
  const { maya, alex, invite, answer, url } = await setup();
  const id = await invite();
  await answer(id);
  expect(
    (await request(maya, `${url}/${periodKey}/${maya}/players/${alex}`, undefined, "DELETE"))
      .status,
  ).toBe(200);
  expect((await answer(id)).status).toBe(409);
  expect((await home(maya)).games[0]?.standings.entries[0]).not.toHaveProperty("playedWith");
  expect((await home(alex)).games[0]?.standings.viewerHasPlayed).toBe(false);
});

it("withdraws an unanswered invitation when the friendship ends", async () => {
  const { maya, alex, invite, answer } = await setup();
  const id = await invite();
  await db.rows("DELETE FROM friendships WHERE user_low=$1 AND user_high=$2", [maya, alex].sort());
  expect(invitation(await home(alex))).toBeUndefined();
  expect((await answer(id)).status).toBe(404);
});

it("leads with the viewer's friend even when another teammate accepted first", async () => {
  const { maya, alex, sam, game, invite, answer } = await setup(true);
  const lee = randomUUID();
  await db.rows("INSERT INTO users(id,display_name) VALUES ($1,'Lee')", [lee]);
  await db.rows("INSERT INTO friendships(user_low,user_high) VALUES ($1,$2)", [lee, sam].sort());
  const [photo] = await db.rows<{ version: string }>(
    "UPDATE users SET avatar_key='sam.png' WHERE id=$1 RETURNING left(md5(avatar_key),8) AS version",
    [sam],
  );
  expect((await answer(await invite())).status).toBe(200);
  expect((await answer(await invite(sam), true, sam)).status).toBe(200);
  const board = async () => {
    const r = await request(lee, `/${game.id}/leaderboard?period=${periodKey}`);
    expect(r.status).toBe(200);
    return r.json();
  };
  expect(await board()).toMatchObject({
    entries: [
      {
        userId: maya,
        displayName: "Maya",
        viaTeammate: true,
        avatarVersion: null,
        rank: 1,
        playedWith: [
          { userId: sam, displayName: "Sam", avatarVersion: photo?.version },
          { userId: alex },
        ],
      },
    ],
  });
  // Blocking the only connected player hides the post instead of promoting a stranger.
  await db.rows("INSERT INTO user_blocks(blocker_id,blocked_id) VALUES ($1,$2)", [sam, lee]);
  expect(await board()).toMatchObject({ entries: [] });
});

it("shares one rank and one conversation across both audiences, preserving private replies and blocks", async () => {
  const { maya, alex, sam, game, answer, invite, url } = await setup();
  const id = await invite();
  expect((await answer(id)).status).toBe(200);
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
  expect(await board(lee)).toMatchObject(fromMaya as object);
  const thread = `${url}/${periodKey}/${maya}/comments`;
  const reaction = `/${game.id}/reactions/${periodKey}/${maya}`;
  expect(
    (await request(lee, thread, { body: "Wow", shared: true, requestId: randomUUID() })).status,
  ).toBe(201);
  expect((await request(sam, thread, { body: "Private", requestId: randomUUID() })).status).toBe(
    201,
  );
  expect(await (await request(sam, thread)).json()).toMatchObject({ total: 2 });
  expect(await (await request(lee, `${url}/${periodKey}/${alex}/comments`)).json()).toMatchObject({
    total: 1,
    comments: [{ body: "Wow" }],
  });
  expect((await request(lee, reaction, { emoji: "🔥" }, "PUT")).status).toBe(200);
  expect((await request(alex, reaction, { emoji: "🔥" }, "PUT")).status).toBe(400);
  expect(await board(sam)).toMatchObject({
    entries: [{ commentCount: 2, reactions: [{ emoji: "🔥", count: 1 }] }],
  });
  await db.rows("INSERT INTO friendships(user_low,user_high) VALUES ($1,$2)", [sam, alex].sort());
  await db.rows("UPDATE games SET score_direction='asc' WHERE id=$1", [game.id]);
  await db.rows(
    "INSERT INTO game_scores(user_id,game_id,period_key,score_value,score_raw) VALUES ($1,$2,$3,50,'50')",
    [sam, game.id, periodKey],
  );
  expect(await board(sam)).toMatchObject({
    entries: [
      { rank: 1, userId: maya, playedWith: [{ userId: alex }] },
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

it("keeps notes from old clients private and ends access after leaving", async () => {
  const { maya, alex, url, game, answer, invite, post } = await setup();
  await request(maya, `${url}/${periodKey}`, undefined, "DELETE");
  await post([alex], { invitations: { recipientIds: [alex], offsetMinutes: 0 } });
  const id = await invite();
  await db.rows("UPDATE game_scores SET score_value=42 WHERE user_id=$1", [maya]);
  expect((await answer(id)).status).toBe(200);
  const lee = randomUUID();
  await db.rows("INSERT INTO users(id,display_name) VALUES ($1,'Lee')", [lee]);
  await db.rows("INSERT INTO friendships(user_low,user_high) VALUES ($1,$2)", [lee, alex].sort());
  const board = `/${game.id}/leaderboard?period=${periodKey}`;
  expect(await (await request(lee, board)).json()).toMatchObject({
    entries: [{ userId: maya, note: null }],
  });
  const thread = `${url}/${periodKey}/${maya}/comments`;
  expect((await request(lee, thread)).status).toBe(200);
  await request(alex, `${url}/${periodKey}/${maya}/players/${alex}`, undefined, "DELETE");
  expect((await request(lee, thread)).status).toBe(404);
  expect(await (await request(lee, board)).json()).toMatchObject({ entries: [] });
});

it("deleting a teammate account keeps the original while deleting its owner clears every credit", async () => {
  const { maya, alex, sam, invite, answer } = await setup(true);
  for (const id of [alex, sam]) await answer(await invite(id), true, id);
  await db.rows("DELETE FROM users WHERE id=$1", [alex]);
  expect((await home(sam)).games[0]?.standings.entries).toMatchObject([
    { userId: maya, playedWith: [{ userId: sam }] },
  ]);
  await db.rows("DELETE FROM users WHERE id=$1", [maya]);
  expect((await home(sam)).games[0]?.standings).toMatchObject({
    entries: [],
    viewerHasPlayed: false,
  });
});
