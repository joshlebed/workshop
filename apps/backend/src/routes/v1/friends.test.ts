// Integration tests for the friends surface (G2a acceptance). Like
// games.test.ts these run the real SQL against in-memory PGlite with the
// actual drizzle/ migrations applied, because the acceptance criteria are DB
// behaviors: a symmetric idempotent edge, friend scores unioned into
// leaderboards, non-friends never visible, and discovery scoped to friends.
//
// Every test creates its own people (random ids) and, where it needs one, its
// own invite link, so any test passes alone and in any order
// (`--sequence.shuffle`). Row counts are scoped to the test's own people. A
// multi-step story (accept, then preview; unfriend, then look everywhere)
// stays inside one test.

import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import type { FriendProfileResponse } from "@workshop/shared/friends";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { findOrCreateGameShareLink } from "../../lib/gameShareLinks.js";
import { signSession } from "../../lib/session.js";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../../db/client.js", () => ({
  getDb: () => testDb,
}));

// Never reach Expo from tests: the friend-request push goes through this mock.
const { sendExpoPushMessages } = vi.hoisted(() => ({
  sendExpoPushMessages: vi.fn(async (messages: { to: string }[]) => ({
    sent: messages.length,
    failed: 0,
    prunedTokens: [] as string[],
    outcomes: messages.map((m) => ({ to: m.to, status: "ok" as const })),
  })),
}));
vi.mock("../../lib/expoPush.js", () => ({ sendExpoPushMessages }));

// Imported after the mock so both routers' `getDb` resolves to PGlite.
import { __internal, friendRoutes } from "./friends.js";
import { gameRoutes } from "./games.js";

const PERIOD = "2026-06-10";
const GLOBLE = "https://globle-game.com/";
const WORDLE = "https://www.nytimes.com/games/wordle/index.html";

function authHeaders(asUser: string): Record<string, string> {
  return {
    Authorization: `Bearer ${signSession(asUser)}`,
    "Content-Type": "application/json",
  };
}

async function rows<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  const res = await client.query<T>(query, params);
  return res.rows;
}

/** A fresh user nobody else in the file knows about. */
async function createUser(displayName: string | null): Promise<string> {
  const id = randomUUID();
  await rows(`INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)`, [
    id,
    `${id}@example.test`,
    displayName,
  ]);
  return id;
}

/** Mints (or re-mints) `asUser`'s share link through the real route. */
async function mintInvite(asUser: string): Promise<{ token: string; url: string }> {
  const res = await friendRoutes.request("/invite", {
    method: "POST",
    headers: authHeaders(asUser),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { token: string; url: string };
}

async function acceptInvite(token: string, asUser: string) {
  return friendRoutes.request(`/requests/${token}/accept`, {
    method: "POST",
    headers: authHeaders(asUser),
  });
}

function pair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

async function addEdge(a: string, b: string) {
  await rows(
    `INSERT INTO friendships (user_low, user_high) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    pair(a, b),
  );
}

/** Friendship edges touching `user`. */
async function edgeCount(user: string): Promise<number> {
  const r = await rows<{ n: number }>(
    `SELECT count(*)::int AS n FROM friendships WHERE user_low = $1 OR user_high = $1`,
    [user],
  );
  return r[0]?.n ?? 0;
}

async function inviteRowCount(inviter: string): Promise<number> {
  const r = await rows<{ n: number }>(
    `SELECT count(*)::int AS n FROM friend_requests WHERE inviter_id = $1`,
    [inviter],
  );
  return r[0]?.n ?? 0;
}

/** Directed (user-to-user) request rows sent by or to any of `users`. */
async function directedRowCount(...users: string[]): Promise<number> {
  const marks = users.map((_, i) => `$${i + 1}`).join(", ");
  const r = await rows<{ n: number }>(
    `SELECT count(*)::int AS n FROM friend_requests
      WHERE invitee_id IS NOT NULL AND (inviter_id IN (${marks}) OR invitee_id IN (${marks}))`,
    users,
  );
  return r[0]?.n ?? 0;
}

async function addGame(url: string, asUser: string): Promise<string> {
  const res = await gameRoutes.request("/", {
    method: "POST",
    headers: authHeaders(asUser),
    body: JSON.stringify({ url }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { game: { id: string } };
  return body.game.id;
}

async function postScore(gameId: string, asUser: string, scoreRaw: string) {
  const res = await gameRoutes.request(`/${gameId}/scores`, {
    method: "PUT",
    headers: authHeaders(asUser),
    body: JSON.stringify({ periodKey: PERIOD, scoreRaw }),
  });
  expect(res.status).toBe(200);
}

async function leaderboard(gameId: string, asUser: string) {
  const res = await gameRoutes.request(`/${gameId}/leaderboard?period=${PERIOD}`, {
    headers: authHeaders(asUser),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    entries: { userId: string; scoreValue: number | null; rank: number | null }[];
  };
}

async function discovery(asUser: string, friendParam?: string) {
  return gameRoutes.request(`/discovery${friendParam ? `?friend=${friendParam}` : ""}`, {
    headers: authHeaders(asUser),
  });
}

async function friendIds(asUser: string): Promise<string[]> {
  const res = await friendRoutes.request("/", { headers: authHeaders(asUser) });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { friends: { userId: string }[] };
  return body.friends.map((f) => f.userId);
}

/**
 * Me and a friend both play Globle (me 4, friend 2); a stranger plays it too
 * (1) and is nobody's friend. The friend also plays Wordle.
 */
async function globleCircle() {
  const me = await createUser("Me");
  const friend = await createUser("Friendly");
  const stranger = await createUser("Stranger");
  await addEdge(me, friend);
  const globleId = await addGame(GLOBLE, me);
  await addGame(GLOBLE, friend);
  await addGame(GLOBLE, stranger);
  const wordleId = await addGame(WORDLE, friend);
  await postScore(globleId, me, "🌎 Jun 10, 2026 🌍\n⬜🟧🟥🟩 = 4");
  await postScore(globleId, friend, "🌎 Jun 10, 2026 🌍\n🟥🟩 = 2");
  await postScore(globleId, stranger, "🌎 Jun 10, 2026 🌍\n🟩 = 1");
  return { me, friend, stranger, globleId, wordleId };
}

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);

  const pglite = new PGlite();
  testDb = drizzle(pglite);
  await migrate(testDb, { migrationsFolder: "./drizzle" });
}, 60_000);

describe("POST /v1/friends/invite", () => {
  it("defaults an absent client header to a Workshop invite URL", async () => {
    const inviter = await createUser("Me");
    const body = await mintInvite(inviter);
    expect(body.token).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(body.url).toBe(`http://localhost:8083/friends/accept/${body.token}`);
  });

  it.each([
    ["workshop", "http://localhost:8083", "https://workshop-a2v.pages.dev"],
    ["highscore", "http://localhost:8082", "https://highscore.live"],
  ] as const)("mints %s-branded invite URLs", async (client, localBase, productionBase) => {
    const inviter = await createUser("Me");
    const res = await friendRoutes.request("/invite", {
      method: "POST",
      headers: { ...authHeaders(inviter), "X-Workshop-Client": client },
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: string; url: string };
    expect(body.url).toBe(`${localBase}/friends/accept/${body.token}`);
    expect(__internal.friendInviteUrl(body.token, client, false)).toBe(
      `${productionBase}/friends/accept/${body.token}`,
    );
  });

  it("rejects an invalid client header", async () => {
    const inviter = await createUser("Me");
    const res = await friendRoutes.request("/invite", {
      method: "POST",
      headers: { ...authHeaders(inviter), "X-Workshop-Client": "https://evil.example" },
    });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ code: "VALIDATION" });
    expect(await inviteRowCount(inviter)).toBe(0);
  });

  it("is idempotent — re-minting returns the same stable link", async () => {
    const inviter = await createUser("Me");
    const first = await mintInvite(inviter);
    const second = await mintInvite(inviter);
    expect(second.token).toBe(first.token);
    expect(await inviteRowCount(inviter)).toBe(1);
  });

  it("requires auth", async () => {
    const res = await friendRoutes.request("/invite", { method: "POST" });
    expect(res.status).toBe(401);
  });
});

describe("GET /v1/friends/requests/:token — public preview", () => {
  it("previews the inviter without auth", async () => {
    const inviter = await createUser("Me");
    const { token } = await mintInvite(inviter);
    const res = await friendRoutes.request(`/requests/${token}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      inviter: { userId: string; displayName: string | null };
      status: string;
    };
    expect(body.inviter).toEqual({ userId: inviter, displayName: "Me" });
    expect(body.status).toBe("pending");
  });

  it("reports viewerIsFriend=false for anonymous, stranger, and the inviter", async () => {
    const inviter = await createUser("Me");
    const stranger = await createUser("Stranger");
    const { token } = await mintInvite(inviter);
    for (const headers of [{}, authHeaders(stranger), authHeaders(inviter)]) {
      const res = await friendRoutes.request(`/requests/${token}`, { headers });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { viewerIsFriend: boolean };
      expect(body.viewerIsFriend).toBe(false);
    }
  });

  it("404s an unknown token", async () => {
    const res = await friendRoutes.request("/requests/zzzzzzzz");
    expect(res.status).toBe(404);
  });

  it("404s a malformed token", async () => {
    const res = await friendRoutes.request("/requests/not%20a%20slug!!");
    expect(res.status).toBe(404);
  });
});

describe("POST /v1/friends/requests/:token/accept", () => {
  it("rejects the inviter accepting their own invite", async () => {
    const inviter = await createUser("Me");
    const { token } = await mintInvite(inviter);
    const res = await acceptInvite(token, inviter);
    expect(res.status).toBe(400);
    expect(await edgeCount(inviter)).toBe(0);
  });

  it("creates one canonical symmetric edge", async () => {
    const inviter = await createUser("Me");
    const accepter = await createUser("Friendly");
    const { token } = await mintInvite(inviter);
    const res = await acceptInvite(token, accepter);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      friend: { userId: string; displayName: string | null; friendsSince: string };
    };
    expect(body.friend.userId).toBe(inviter);
    expect(body.friend.displayName).toBe("Me");

    const edges = await rows<{ user_low: string; user_high: string }>(
      `SELECT user_low, user_high FROM friendships WHERE user_low = $1 OR user_high = $1`,
      [inviter],
    );
    const [low, high] = pair(inviter, accepter);
    expect(edges).toEqual([{ user_low: low, user_high: high }]);

    // The link is reusable, so accepting never consumes it — the row's
    // legacy single-use columns stay at their defaults.
    const request = await rows<{ status: string; invitee_id: string | null }>(
      `SELECT status, invitee_id FROM friend_requests WHERE token = $1`,
      [token],
    );
    expect(request[0]).toEqual({ status: "pending", invitee_id: null });
  });

  it("previews with viewerIsFriend=true once the edge exists", async () => {
    const inviter = await createUser("Me");
    const accepter = await createUser("Friendly");
    const { token } = await mintInvite(inviter);
    expect((await acceptInvite(token, accepter)).status).toBe(200);

    const res = await friendRoutes.request(`/requests/${token}`, {
      headers: authHeaders(accepter),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { viewerIsFriend: boolean };
    expect(body.viewerIsFriend).toBe(true);
  });

  it("re-accepting by the same user is idempotent, not an error", async () => {
    const inviter = await createUser("Me");
    const accepter = await createUser("Friendly");
    const { token } = await mintInvite(inviter);
    expect((await acceptInvite(token, accepter)).status).toBe(200);

    const replay = await acceptInvite(token, accepter);
    expect(replay.status).toBe(200);
    expect(await edgeCount(inviter)).toBe(1);
  });

  it("is reusable — a different user can accept the same link", async () => {
    const inviter = await createUser("Me");
    const first = await createUser("Friendly");
    const second = await createUser("Reuser");
    const { token } = await mintInvite(inviter);
    expect((await acceptInvite(token, first)).status).toBe(200);

    const res = await acceptInvite(token, second);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { friend: { userId: string } };
    expect(body.friend.userId).toBe(inviter);

    // Two independent edges now exist (inviter↔first and inviter↔second).
    expect(await edgeCount(inviter)).toBe(2);
    expect((await friendIds(inviter)).sort()).toEqual([first, second].sort());
  });
});

describe("POST /v1/friends/invite/reset", () => {
  it("requires auth", async () => {
    const res = await friendRoutes.request("/invite/reset", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("rotates the token on the same single row, invalidating the old link", async () => {
    const inviter = await createUser("Me");
    const { token: previous } = await mintInvite(inviter);
    const res = await friendRoutes.request("/invite/reset", {
      method: "POST",
      headers: authHeaders(inviter),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string; url: string };
    expect(body.token).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(body.token).not.toBe(previous);
    expect(body.url).toContain(body.token);

    // The slug rotated in place — still exactly one row for the inviter.
    expect(await inviteRowCount(inviter)).toBe(1);

    // Old link is dead; the new link previews fine.
    const oldPreview = await friendRoutes.request(`/requests/${previous}`);
    expect(oldPreview.status).toBe(404);
    const newPreview = await friendRoutes.request(`/requests/${body.token}`);
    expect(newPreview.status).toBe(200);
  });

  it("the rotated link still works end-to-end (reusable as before)", async () => {
    const inviter = await createUser("Me");
    const accepter = await createUser("Friendly");
    const { token } = await mintInvite(inviter);
    expect((await acceptInvite(token, accepter)).status).toBe(200);

    const reset = await friendRoutes.request("/invite/reset", {
      method: "POST",
      headers: authHeaders(inviter),
    });
    expect(reset.status).toBe(200);
    const { token: rotated } = (await reset.json()) as { token: string };

    // The accepter is already a friend, so this re-accept is idempotent — but
    // it must still 200, proving the rotated slug accepts.
    expect((await acceptInvite(rotated, accepter)).status).toBe(200);
    expect(await edgeCount(inviter)).toBe(1);
  });
});

describe("GET /v1/friends", () => {
  it("lists my friends (both directions of the edge)", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    const stranger = await createUser("Stranger");
    await addEdge(me, friend);

    expect(await friendIds(me)).toEqual([friend]);
    expect(await friendIds(friend)).toEqual([me]);
    expect(await friendIds(stranger)).toEqual([]);
  });

  it("carries avatarVersion: null without a picture, a hash that changes with it", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    await addEdge(me, friend);

    type Body = { friends: { userId: string; avatarVersion: string | null }[] };
    const read = async () =>
      ((await (await friendRoutes.request("/", { headers: authHeaders(me) })).json()) as Body)
        .friends[0]?.avatarVersion;
    expect(await read()).toBeNull();

    await rows("UPDATE users SET avatar_key = $1 WHERE id = $2", ["avatar/x/one.png", friend]);
    const first = await read();
    expect(first).toMatch(/^[0-9a-f]{8}$/);
    await rows("UPDATE users SET avatar_key = $1 WHERE id = $2", ["avatar/x/two.png", friend]);
    const second = await read();
    expect(second).toMatch(/^[0-9a-f]{8}$/);
    expect(second).not.toBe(first);
  });
});

describe("leaderboard union (G2a acceptance)", () => {
  it("a friend's score appears in my leaderboard for a shared game — a non-friend's never does", async () => {
    const { me, friend, stranger, globleId } = await globleCircle();

    const board = await leaderboard(globleId, me);
    expect(board.entries.map((e) => e.userId).sort()).toEqual([me, friend].sort());
    expect(board.entries.find((e) => e.userId === friend)).toMatchObject({
      scoreValue: 2,
      rank: 1,
    });
    expect(board.entries.find((e) => e.userId === me)).toMatchObject({ scoreValue: 4, rank: 2 });
    expect(board.entries.map((e) => e.userId)).not.toContain(stranger);
  });

  it("the GET /v1/games standings block unions friends too (and never non-friends)", async () => {
    const { me, friend, stranger, globleId } = await globleCircle();

    const res = await gameRoutes.request(`/?period=${PERIOD}`, { headers: authHeaders(me) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      games: {
        gameId: string;
        standings: { entries: { userId: string }[]; viewerHasPlayed: boolean };
      }[];
    };
    const shared = body.games.find((g) => g.gameId === globleId);
    expect(shared?.standings.viewerHasPlayed).toBe(true);
    const visible = shared?.standings.entries.map((e) => e.userId) ?? [];
    expect(visible.sort()).toEqual([me, friend].sort());
    expect(visible).not.toContain(stranger);
  });
});

describe("GET /v1/games/discovery", () => {
  it("returns a friend's game I haven't added, with the friends who play it — never a non-friend's", async () => {
    const { me, friend, stranger, wordleId } = await globleCircle();
    await addGame("https://travle.earth/", stranger);

    const res = await discovery(me);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      games: { game: { id: string }; friends: { userId: string; displayName: string | null }[] }[];
    };
    // The shared game (already in my list) and the stranger's game are absent.
    expect(body.games.map((g) => g.game.id)).toEqual([wordleId]);
    expect(body.games[0]?.friends).toEqual([{ userId: friend, displayName: "Friendly" }]);
  });

  it("?friend= filters to that friend's games", async () => {
    const { me, friend, wordleId } = await globleCircle();
    const res = await discovery(me, friend);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { games: { game: { id: string } }[] };
    expect(body.games.map((g) => g.game.id)).toEqual([wordleId]);
  });

  it("?friend= 404s for a non-friend", async () => {
    const me = await createUser("Me");
    const stranger = await createUser("Stranger");
    await addGame(WORDLE, stranger);
    const res = await discovery(me, stranger);
    expect(res.status).toBe(404);
  });

  it("?friend= 404s for a malformed id", async () => {
    const me = await createUser("Me");
    const res = await discovery(me, "not-a-uuid");
    expect(res.status).toBe(404);
  });

  it("?users= ranks games across friends and friends-of-friends, and 404s a stranger", async () => {
    const { me, friend, stranger, wordleId } = await globleCircle();
    // `mutualUser` is friends with `friend` only — a friend-of-friend to `me`.
    const mutualUser = await createUser("Mutual");
    await addEdge(friend, mutualUser);
    const mutualGameId = await addGame("https://worldle.teuteuf.fr/", mutualUser);
    // The mutual also plays the friend-only game, so it ranks first (2 players).
    await addGame(WORDLE, mutualUser);

    const res = await gameRoutes.request(`/discovery?users=${friend},${mutualUser}`, {
      headers: authHeaders(me),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      games: { game: { id: string }; friends: { userId: string }[] }[];
      friendGameCount?: number;
    };
    expect(body.games.map((g) => g.game.id)).toEqual([wordleId, mutualGameId]);
    expect(body.games[0]?.friends.map((f) => f.userId).sort()).toEqual([friend, mutualUser].sort());
    expect(body.friendGameCount).toBeUndefined();

    // A stranger with no mutual friends is not a valid member of the set.
    const probe = await gameRoutes.request(`/discovery?users=${friend},${stranger}`, {
      headers: authHeaders(me),
    });
    expect(probe.status).toBe(404);
    const bad = await gameRoutes.request("/discovery?users=nope", { headers: authHeaders(me) });
    expect(bad.status).toBe(400);
  });

  it("a user with no friends gets an empty list", async () => {
    const loner = await createUser("Loner");
    const res = await discovery(loner);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { games: unknown[] };
    expect(body.games).toEqual([]);
  });
});

describe("DELETE /v1/friends/:userId", () => {
  it("unfriending removes visibility everywhere (scores stay stored)", async () => {
    const { me, friend, globleId } = await globleCircle();
    // Precondition: the friend is visible on every surface before the unfriend.
    expect(await friendIds(me)).toEqual([friend]);

    const res = await friendRoutes.request(`/${friend}`, {
      method: "DELETE",
      headers: authHeaders(me),
    });
    expect(res.status).toBe(200);

    expect(await friendIds(me)).toEqual([]);

    const board = await leaderboard(globleId, me);
    expect(board.entries.map((e) => e.userId)).toEqual([me]);

    const disc = await discovery(me);
    const discBody = (await disc.json()) as { games: unknown[] };
    expect(discBody.games).toEqual([]);

    // The ex-friend's scores are still stored — just not mutually visible.
    const scores = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM game_scores WHERE user_id = $1`,
      [friend],
    );
    expect(scores[0]?.n).toBe(1);
  });

  it("is idempotent and rejects self-unfriend", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    await addEdge(me, friend);
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await friendRoutes.request(`/${friend}`, {
        method: "DELETE",
        headers: authHeaders(me),
      });
      expect(res.status).toBe(200);
    }
    expect(await edgeCount(me)).toBe(0);

    const self = await friendRoutes.request(`/${me}`, {
      method: "DELETE",
      headers: authHeaders(me),
    });
    expect(self.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Directed friend requests + mutuals + profiles (the social-features pass).
// ---------------------------------------------------------------------------

async function sendRequest(asUser: string, toUser: string) {
  return friendRoutes.request("/requests", {
    method: "POST",
    headers: authHeaders(asUser),
    body: JSON.stringify({ userId: toUser }),
  });
}

async function listRequests(asUser: string) {
  const res = await friendRoutes.request("/requests", { headers: authHeaders(asUser) });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    inbound: { userId: string; displayName: string | null; requestedAt: string }[];
    outbound: { userId: string; displayName: string | null; requestedAt: string }[];
  };
}

describe("directed friend requests — send / list / accept / deny / cancel", () => {
  it("sending creates one pending request visible from both sides", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    const res = await sendRequest(friend, me);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { status: string; friend: unknown };
    expect(body).toEqual({ status: "pending", friend: null });

    const mine = await listRequests(me);
    expect(mine.inbound.map((r) => r.userId)).toEqual([friend]);
    expect(mine.inbound[0]?.displayName).toBe("Friendly");
    // No picture → null, so the client draws initials without fetching.
    expect(mine.inbound[0]).toHaveProperty("avatarVersion", null);
    expect(mine.outbound).toEqual([]);

    const theirs = await listRequests(friend);
    expect(theirs.outbound.map((r) => r.userId)).toEqual([me]);
    expect(theirs.outbound[0]).toHaveProperty("avatarVersion", null);
    expect(theirs.inbound).toEqual([]);
  });

  it("re-sending is idempotent — still one pending row", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    expect((await sendRequest(friend, me)).status).toBe(201);
    const res = await sendRequest(friend, me);
    expect(res.status).toBe(201);
    expect(await directedRowCount(me, friend)).toBe(1);
  });

  it("a play link (`via`, sent by old JS) never forms the friendship: the request stays pending", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    const stranger = await createUser("Stranger");
    // `stranger` holds `me`'s play link (as a score-share recipient would).
    for (const via of [
      await findOrCreateGameShareLink(me, PERIOD),
      await findOrCreateGameShareLink(friend, PERIOD),
    ]) {
      const res = await friendRoutes.request("/requests", {
        method: "POST",
        headers: authHeaders(stranger),
        body: JSON.stringify({ userId: me, via }),
      });
      expect(res.status).toBe(201);
      expect(((await res.json()) as { status: string }).status).toBe("pending");
    }
    expect(await edgeCount(stranger)).toBe(0);
  });

  it("rejects self-requests and unknown targets", async () => {
    const me = await createUser("Me");
    const self = await sendRequest(me, me);
    expect(self.status).toBe(400);
    const unknown = await sendRequest(me, randomUUID());
    expect(unknown.status).toBe(404);
  });

  it("share-link minting ignores directed rows", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    expect((await sendRequest(friend, me)).status).toBe(201);
    // `friend` has a directed row but no link row — minting must create a
    // fresh token, not reuse the directed request.
    const body = await mintInvite(friend);
    expect(body.token).toMatch(/^[A-Za-z0-9]{8}$/);
    const linkRows = await rows<{ invitee_id: string | null }>(
      `SELECT invitee_id FROM friend_requests WHERE token = $1`,
      [body.token],
    );
    expect(linkRows[0]).toEqual({ invitee_id: null });
    expect(await inviteRowCount(friend)).toBe(2);
  });

  it("accepting forms the edge and consumes the request", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    expect((await sendRequest(friend, me)).status).toBe(201);

    const res = await friendRoutes.request(`/requests/user/${friend}/accept`, {
      method: "POST",
      headers: authHeaders(me),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      friend: { userId: string; displayName: string | null; friendsSince: string };
    };
    expect(body.friend.userId).toBe(friend);
    expect(body.friend.displayName).toBe("Friendly");

    expect(await directedRowCount(me, friend)).toBe(0);
    const mine = await listRequests(me);
    expect(mine.inbound).toEqual([]);
    expect(await friendIds(me)).toEqual([friend]);
  });

  it("accept 404s when nothing is pending", async () => {
    const me = await createUser("Me");
    const stranger = await createUser("Stranger");
    const res = await friendRoutes.request(`/requests/user/${stranger}/accept`, {
      method: "POST",
      headers: authHeaders(me),
    });
    expect(res.status).toBe(404);
  });

  it("sending to an existing friend returns accepted without a new row", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    await addEdge(me, friend);
    const res = await sendRequest(me, friend);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; friend: { friendsSince: string } };
    expect(body.status).toBe("accepted");
    expect(body.friend.friendsSince).toBeTruthy();
    expect(await directedRowCount(me, friend)).toBe(0);
  });

  it("deny silently deletes and the sender can re-request", async () => {
    const me = await createUser("Me");
    const stranger = await createUser("Stranger");
    const sent = await sendRequest(stranger, me);
    expect(sent.status).toBe(201);

    const deny = await friendRoutes.request(`/requests/user/${stranger}`, {
      method: "DELETE",
      headers: authHeaders(me),
    });
    expect(deny.status).toBe(200);
    expect(await directedRowCount(me, stranger)).toBe(0);

    // No edge was formed, and re-requesting works.
    expect(await edgeCount(me)).toBe(0);
    const again = await sendRequest(stranger, me);
    expect(again.status).toBe(201);
    expect(await directedRowCount(me, stranger)).toBe(1);
  });

  it("the sender can cancel their own outbound request", async () => {
    const me = await createUser("Me");
    const stranger = await createUser("Stranger");
    expect((await sendRequest(stranger, me)).status).toBe(201);

    const cancel = await friendRoutes.request(`/requests/user/${me}`, {
      method: "DELETE",
      headers: authHeaders(stranger),
    });
    expect(cancel.status).toBe(200);
    expect(await directedRowCount(me, stranger)).toBe(0);
  });

  it("cross-requests auto-accept", async () => {
    const me = await createUser("Me");
    const reuser = await createUser("Reuser");
    const first = await sendRequest(reuser, me);
    expect(first.status).toBe(201);

    const second = await sendRequest(me, reuser);
    expect(second.status).toBe(201);
    const body = (await second.json()) as { status: string; friend: { userId: string } };
    expect(body.status).toBe("accepted");
    expect(body.friend.userId).toBe(reuser);

    expect(await directedRowCount(me, reuser)).toBe(0);
    expect(await friendIds(me)).toEqual([reuser]);
  });

  it("a share-link accept consumes a pending directed request", async () => {
    const me = await createUser("Me");
    const dave = await createUser("Dave");
    const { token } = await mintInvite(me);
    const sent = await sendRequest(dave, me);
    expect(sent.status).toBe(201);

    // Dave then opens my reusable link instead of waiting.
    const res = await acceptInvite(token, dave);
    expect(res.status).toBe(200);
    expect(await directedRowCount(me, dave)).toBe(0);
    const mine = await listRequests(me);
    expect(mine.inbound).toEqual([]);
  });
});

/**
 * My friends are Friendly, Reuser and Dave. Alice is a friend of Friendly and
 * Reuser (two mutuals); Bob is a friend of Friendly (one mutual).
 */
async function mutualsGraph() {
  const me = await createUser("Me");
  const friend = await createUser("Friendly");
  const reuser = await createUser("Reuser");
  const dave = await createUser("Dave");
  const alice = await createUser("Alice");
  const bob = await createUser("Bob");
  for (const mine of [friend, reuser, dave]) await addEdge(me, mine);
  await addEdge(alice, friend);
  await addEdge(alice, reuser);
  await addEdge(bob, friend);
  return { me, friend, reuser, dave, alice, bob };
}

describe("GET /v1/friends/mutuals", () => {
  it("ranks friends-of-friends by mutual count with named connectors", async () => {
    const { me, friend, reuser, dave, alice, bob } = await mutualsGraph();
    await rows("UPDATE users SET avatar_key = $1 WHERE id = $2", ["avatar/x/alice.png", alice]);

    const res = await friendRoutes.request("/mutuals", { headers: authHeaders(me) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      mutuals: {
        userId: string;
        displayName: string | null;
        mutualCount: number;
        mutualFriends: { userId: string; displayName: string | null }[];
      }[];
    };
    expect(body.mutuals.map((m) => m.userId)).toEqual([alice, bob]);
    expect(body.mutuals[0]).toMatchObject({ displayName: "Alice", mutualCount: 2 });
    expect(body.mutuals[0]?.mutualFriends.map((f) => f.displayName)).toEqual([
      "Friendly",
      "Reuser",
    ]);
    expect(body.mutuals[1]).toMatchObject({ displayName: "Bob", mutualCount: 1 });
    // A picture gets a version; no picture is null (the client skips the fetch).
    expect(body.mutuals[0]).toHaveProperty("avatarVersion", expect.stringMatching(/^[0-9a-f]{8}$/));
    expect(body.mutuals[1]).toHaveProperty("avatarVersion", null);
    // Existing friends and the viewer never appear as candidates.
    const ids = body.mutuals.map((m) => m.userId);
    for (const known of [me, friend, reuser, dave]) expect(ids).not.toContain(known);
  });

  it("a user with no friends has no mutuals", async () => {
    const loner = await createUser("Loner");
    const res = await friendRoutes.request("/mutuals", { headers: authHeaders(loner) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { mutuals: unknown[] };
    expect(body.mutuals).toEqual([]);
  });
});

describe("GET /v1/friends/users/:userId — profile", () => {
  it("a friend's profile carries games with the period score + viewer overlap", async () => {
    const { me, friend } = await globleCircle();
    const alice = await createUser("Alice");
    const bob = await createUser("Bob");
    await addEdge(alice, friend);
    await addEdge(bob, friend);

    const res = await friendRoutes.request(`/users/${friend}?period=${PERIOD}`, {
      headers: authHeaders(me),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as FriendProfileResponse;
    expect(body.user).toEqual({ userId: friend, displayName: "Friendly" });
    expect(body.relationship).toBe("friends");
    expect(body.friendsSince).toBeTruthy();
    expect(body.periodKey).toBe(PERIOD);
    // Both orientations of the edge; includes me and non-mutual friends,
    // but no emails, scores, pending requests or friendship provenance.
    expect(body.friends).toEqual([
      { userId: alice, displayName: "Alice", avatarVersion: null },
      { userId: bob, displayName: "Bob", avatarVersion: null },
      { userId: me, displayName: "Me", avatarVersion: null },
    ]);
    // Friend has Globle (scored 2, which I also have) and Wordle (unplayed).
    expect(body.games).toHaveLength(2);
    const globle = body.games?.find((g) => g.game.title === "Globle");
    const wordle = body.games?.find((g) => g.game.title === "Wordle");
    expect(globle).toMatchObject({ viewerHasGame: true, score: { scoreValue: 2 } });
    expect(wordle).toMatchObject({ viewerHasGame: false, score: null });
  });

  it("my own profile reads as self with games attached", async () => {
    const { me, friend, reuser, dave } = await mutualsGraph();
    await addGame(GLOBLE, me);
    const res = await friendRoutes.request(`/users/${me}`, { headers: authHeaders(me) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as FriendProfileResponse;
    expect(body.relationship).toBe("self");
    expect(body.games?.map((g) => g.game.title)).toEqual(["Globle"]);
    expect(body.friends?.map((person) => person.userId)).toEqual([dave, friend, reuser]);
    expect(body.mutualFriends).toEqual([]);
  });

  it("a mutual's profile shows games but withholds scores", async () => {
    const { me, alice } = await mutualsGraph();
    await addGame(GLOBLE, me);
    // Alice (not my friend) plays Globle — which I also have — and scored today.
    const globleId = await addGame(GLOBLE, alice);
    await postScore(globleId, alice, "🌎 Jun 10, 2026 🌍\n🟩 = 1");

    const res = await friendRoutes.request(`/users/${alice}?period=${PERIOD}`, {
      headers: authHeaders(me),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      relationship: string;
      friends: unknown;
      games: { game: { title: string }; viewerHasGame: boolean; score: unknown }[];
      mutualFriends: { displayName: string | null }[];
    };
    expect(body.relationship).toBe("none");
    expect(body.friends).toBeNull();
    expect(body.games.map((g) => g.game.title)).toEqual(["Globle"]);
    expect(body.games[0]).toMatchObject({ viewerHasGame: true, score: null });
    expect(body.mutualFriends.map((f) => f.displayName).sort()).toEqual(["Friendly", "Reuser"]);
  });

  it("reflects outbound/inbound pending requests", async () => {
    const { me, alice } = await mutualsGraph();
    const sent = await sendRequest(me, alice);
    expect(sent.status).toBe(201);

    const outbound = await friendRoutes.request(`/users/${alice}`, { headers: authHeaders(me) });
    expect(await outbound.json()).toMatchObject({ relationship: "outbound", friends: null });

    const inbound = await friendRoutes.request(`/users/${me}`, { headers: authHeaders(alice) });
    expect(await inbound.json()).toMatchObject({ relationship: "inbound", friends: null });
  });

  it("404s a stranger with no relationship and no mutuals (and bad ids)", async () => {
    const { me } = await mutualsGraph();
    const stranger = await createUser("Stranger");
    const res = await friendRoutes.request(`/users/${stranger}`, { headers: authHeaders(me) });
    expect(res.status).toBe(404);

    const malformed = await friendRoutes.request("/users/not-a-uuid", {
      headers: authHeaders(me),
    });
    expect(malformed.status).toBe(404);

    const missing = await friendRoutes.request(`/users/${randomUUID()}`, {
      headers: authHeaders(me),
    });
    expect(missing.status).toBe(404);
  });

  it("lets the real admin open a stranger's profile, as a stranger sees it", async () => {
    const me = await createUser("Me");
    const stranger = await createUser("Stranger");
    // Admin is decided by email (lib/admin.ts); this is a synthetic PGlite row.
    const admin = randomUUID();
    await rows(
      "INSERT INTO users (id, email, display_name) VALUES ($1, 'joshlebed@gmail.com', 'Admin')",
      [admin],
    );
    try {
      const res = await friendRoutes.request(`/users/${stranger}`, {
        headers: authHeaders(admin),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ relationship: "none", friends: null });

      // Impersonating someone: the gate reads the real admin, not the subject.
      const impersonating = await friendRoutes.request(`/users/${stranger}`, {
        headers: {
          Authorization: `Bearer ${signSession(me, { impersonatorUserId: admin })}`,
        },
      });
      expect(impersonating.status).toBe(200);

      // An impersonated non-admin alone still gets the 404.
      const plain = await friendRoutes.request(`/users/${stranger}`, { headers: authHeaders(me) });
      expect(plain.status).toBe(404);
    } finally {
      // The admin email is unique: free it for any other test that needs it.
      await rows("DELETE FROM users WHERE id = $1", [admin]);
    }
  });

  it("hides blocked people in both directions, even through a shared friend", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    const alice = await createUser("Alice");
    const bob = await createUser("Bob");
    await addEdge(me, friend);
    await addEdge(alice, friend);
    await addEdge(bob, friend);
    await rows("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2), ($3, $1)", [
      me,
      alice,
      bob,
    ]);

    const res = await friendRoutes.request(`/users/${friend}`, { headers: authHeaders(me) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      friends: [{ userId: me, displayName: "Me", avatarVersion: null }],
    });
    for (const target of [alice, bob]) {
      const blocked = await friendRoutes.request(`/users/${target}`, {
        headers: authHeaders(me),
      });
      expect(blocked.status).toBe(404);
    }
  });

  it("a link vouches for a profile, never its friend list", async () => {
    const me = await createUser("Me");
    const stranger = await createUser("Stranger");
    const link = await findOrCreateGameShareLink(stranger, PERIOD);
    const res = await friendRoutes.request(`/users/${stranger}?via=${link}`, {
      headers: authHeaders(me),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ relationship: "none", friends: null });
  });

  it("revokes the list after unfriend even if a mutual still permits the profile", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    const reuser = await createUser("Reuser");
    await addEdge(me, friend);
    await addEdge(me, reuser);
    await addEdge(friend, reuser);

    const removed = await friendRoutes.request(`/${friend}`, {
      method: "DELETE",
      headers: authHeaders(me),
    });
    expect(removed.status).toBe(200);
    const res = await friendRoutes.request(`/users/${friend}`, { headers: authHeaders(me) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ relationship: "none", friends: null });
  });

  it("returns an empty list for yourself without friends, and requires authentication", async () => {
    const loner = await createUser("Loner");
    const res = await friendRoutes.request(`/users/${loner}`, {
      headers: authHeaders(loner),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ relationship: "self", friends: [] });
    expect((await friendRoutes.request(`/users/${loner}`)).status).toBe(401);
  });

  it("rejects an invalid period", async () => {
    const me = await createUser("Me");
    const friend = await createUser("Friendly");
    await addEdge(me, friend);
    const res = await friendRoutes.request(`/users/${friend}?period=bad%20period!!`, {
      headers: authHeaders(me),
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /v1/friends/requests — recipient push", () => {
  /** A named sender, a nameless sender, and a recipient with two devices. */
  async function pushActors() {
    const sender = await createUser("Sendy");
    const recipient = await createUser("Recip");
    const anonymous = await createUser(null);
    await rows(
      `INSERT INTO push_tokens (user_id, expo_push_token, platform, timezone) VALUES
         ($1, $2, 'ios', 'UTC'),
         ($1, $3, 'ios', 'UTC')`,
      [recipient, `ExponentPushToken[${recipient}-a]`, `ExponentPushToken[${recipient}-b]`],
    );
    sendExpoPushMessages.mockClear();
    return { sender, recipient, anonymous };
  }

  it("pushes every device of the recipient on a fresh request, once", async () => {
    const { sender, recipient } = await pushActors();
    const res = await sendRequest(sender, recipient);
    expect(res.status).toBe(201);
    expect(sendExpoPushMessages).toHaveBeenCalledTimes(1);
    const messages = sendExpoPushMessages.mock.calls[0]?.[0];
    expect(messages).toEqual(
      [`ExponentPushToken[${recipient}-a]`, `ExponentPushToken[${recipient}-b]`].map((to) => ({
        recipientId: recipient,
        to,
        title: "New friend request",
        body: "Sendy wants to be friends on HighScore",
        data: { kind: "friend_request", userId: sender, url: "highscore:///profile" },
        sound: "default",
      })),
    );

    // A duplicate send no-ops on the unique index and must not re-push.
    const again = await sendRequest(sender, recipient);
    expect(again.status).toBe(201);
    expect(sendExpoPushMessages).toHaveBeenCalledTimes(1);
  });

  it("falls back to 'Someone' for a sender with no display name", async () => {
    const { anonymous, recipient } = await pushActors();
    const res = await sendRequest(anonymous, recipient);
    expect(res.status).toBe(201);
    expect(sendExpoPushMessages.mock.calls[0]?.[0][0]).toMatchObject({
      body: "Someone wants to be friends on HighScore",
    });
  });

  it("skips the push when the recipient has no registered device", async () => {
    const { anonymous, sender } = await pushActors();
    const res = await sendRequest(anonymous, sender);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ status: "pending", friend: null });
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
  });

  it("still answers 201 when the push helper throws", async () => {
    const { sender, recipient } = await pushActors();
    sendExpoPushMessages.mockRejectedValueOnce(new Error("expo down"));
    const res = await sendRequest(sender, recipient);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ status: "pending", friend: null });
    expect(sendExpoPushMessages).toHaveBeenCalledTimes(1);
  });
});
