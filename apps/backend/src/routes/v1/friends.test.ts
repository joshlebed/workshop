// Integration tests for the friends surface (G2a acceptance). Like
// games.test.ts these run the real SQL against in-memory PGlite with the
// actual drizzle/ migrations applied, because the acceptance criteria are DB
// behaviors: a symmetric idempotent edge, friend scores unioned into
// leaderboards, non-friends never visible, and discovery scoped to friends.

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

// These tests cover the rules from before pokes v2 went public (`POKES_V2_PUBLIC`
// false): an invite link or a play link makes the friendship at once. That code is still in the tree until the
// cleanup that removes the gate; the rules in force are covered by
// `pokesV2.test.ts` and `challengeLinks.test.ts`.
vi.mock("@workshop/shared/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@workshop/shared/constants")>()),
  POKES_V2_PUBLIC: false,
}));

// Imported after the mock so both routers' `getDb` resolves to PGlite.
import { __internal, friendRoutes } from "./friends.js";
import { gameRoutes } from "./games.js";

const me = "00000000-0000-4000-8000-000000000011";
const friend = "00000000-0000-4000-8000-000000000012";
const stranger = "00000000-0000-4000-8000-000000000013";
// A second accepter, used to prove a friend link is reusable (not single-use).
const reuser = "00000000-0000-4000-8000-000000000014";
const PERIOD = "2026-06-10";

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

let inviteToken: string;

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);

  const pglite = new PGlite();
  testDb = drizzle(pglite);
  await migrate(testDb, { migrationsFolder: "./drizzle" });

  await rows(
    `INSERT INTO users (id, email, display_name) VALUES
       ($1, 'me@example.com', 'Me'),
       ($2, 'friend@example.com', 'Friendly'),
       ($3, 'stranger@example.com', 'Stranger'),
       ($4, 'reuser@example.com', 'Reuser')`,
    [me, friend, stranger, reuser],
  );
}, 60_000);

describe("POST /v1/friends/invite", () => {
  it("defaults an absent client header to a Workshop invite URL", async () => {
    const res = await friendRoutes.request("/invite", {
      method: "POST",
      headers: authHeaders(me),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: string; url: string };
    expect(body.token).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(body.url).toBe(`http://localhost:8083/friends/accept/${body.token}`);
    inviteToken = body.token;
  });

  it.each([
    ["workshop", "http://localhost:8083", "https://workshop-a2v.pages.dev"],
    ["highscore", "http://localhost:8082", "https://highscore.live"],
  ] as const)("mints %s-branded invite URLs", async (client, localBase, productionBase) => {
    const res = await friendRoutes.request("/invite", {
      method: "POST",
      headers: { ...authHeaders(me), "X-Workshop-Client": client },
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: string; url: string };
    expect(body.url).toBe(`${localBase}/friends/accept/${body.token}`);
    expect(__internal.friendInviteUrl(body.token, client, false)).toBe(
      `${productionBase}/friends/accept/${body.token}`,
    );
  });

  it("rejects an invalid client header", async () => {
    const res = await friendRoutes.request("/invite", {
      method: "POST",
      headers: { ...authHeaders(me), "X-Workshop-Client": "https://evil.example" },
    });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ code: "VALIDATION" });
  });

  it("is idempotent — re-minting returns the same stable link", async () => {
    const res = await friendRoutes.request("/invite", {
      method: "POST",
      headers: authHeaders(me),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: string };
    expect(body.token).toBe(inviteToken);
    const count = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM friend_requests WHERE inviter_id = $1`,
      [me],
    );
    expect(count[0]?.n).toBe(1);
  });

  it("requires auth", async () => {
    const res = await friendRoutes.request("/invite", { method: "POST" });
    expect(res.status).toBe(401);
  });
});

describe("GET /v1/friends/requests/:token — public preview", () => {
  it("previews the inviter without auth", async () => {
    const res = await friendRoutes.request(`/requests/${inviteToken}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      inviter: { userId: string; displayName: string | null };
      status: string;
    };
    expect(body.inviter).toEqual({ userId: me, displayName: "Me" });
    expect(body.status).toBe("pending");
  });

  it("reports viewerIsFriend=false for anonymous, stranger, and the inviter", async () => {
    for (const headers of [{}, authHeaders(stranger), authHeaders(me)]) {
      const res = await friendRoutes.request(`/requests/${inviteToken}`, { headers });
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
    const res = await friendRoutes.request(`/requests/${inviteToken}/accept`, {
      method: "POST",
      headers: authHeaders(me),
    });
    expect(res.status).toBe(400);
  });

  it("creates one canonical symmetric edge", async () => {
    const res = await friendRoutes.request(`/requests/${inviteToken}/accept`, {
      method: "POST",
      headers: authHeaders(friend),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      friend: { userId: string; displayName: string | null; friendsSince: string };
    };
    expect(body.friend.userId).toBe(me);
    expect(body.friend.displayName).toBe("Me");

    const edges = await rows<{ user_low: string; user_high: string }>(
      `SELECT user_low, user_high FROM friendships`,
    );
    expect(edges).toEqual([
      { user_low: me < friend ? me : friend, user_high: me < friend ? friend : me },
    ]);

    // The link is reusable, so accepting never consumes it — the row's
    // legacy single-use columns stay at their defaults.
    const request = await rows<{ status: string; invitee_id: string | null }>(
      `SELECT status, invitee_id FROM friend_requests WHERE token = $1`,
      [inviteToken],
    );
    expect(request[0]).toEqual({ status: "pending", invitee_id: null });
  });

  it("previews with viewerIsFriend=true once the edge exists", async () => {
    const res = await friendRoutes.request(`/requests/${inviteToken}`, {
      headers: authHeaders(friend),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { viewerIsFriend: boolean };
    expect(body.viewerIsFriend).toBe(true);
  });

  it("re-accepting by the same user is idempotent, not an error", async () => {
    const res = await friendRoutes.request(`/requests/${inviteToken}/accept`, {
      method: "POST",
      headers: authHeaders(friend),
    });
    expect(res.status).toBe(200);
    const count = await rows<{ n: number }>(`SELECT count(*)::int AS n FROM friendships`);
    expect(count[0]?.n).toBe(1);
  });

  it("is reusable — a different user can accept the same link", async () => {
    const res = await friendRoutes.request(`/requests/${inviteToken}/accept`, {
      method: "POST",
      headers: authHeaders(reuser),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { friend: { userId: string } };
    expect(body.friend.userId).toBe(me);

    // A second, independent edge now exists (me↔friend and me↔reuser).
    const count = await rows<{ n: number }>(`SELECT count(*)::int AS n FROM friendships`);
    expect(count[0]?.n).toBe(2);

    // Clean up so the later visibility tests still see `friend` as my only
    // friend (and `stranger` / `reuser` as non-friends).
    const cleanup = await friendRoutes.request(`/${reuser}`, {
      method: "DELETE",
      headers: authHeaders(me),
    });
    expect(cleanup.status).toBe(200);
    const after = await rows<{ n: number }>(`SELECT count(*)::int AS n FROM friendships`);
    expect(after[0]?.n).toBe(1);
  });
});

describe("POST /v1/friends/invite/reset", () => {
  it("requires auth", async () => {
    const res = await friendRoutes.request("/invite/reset", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("rotates the token on the same single row, invalidating the old link", async () => {
    const previous = inviteToken;
    const res = await friendRoutes.request("/invite/reset", {
      method: "POST",
      headers: authHeaders(me),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string; url: string };
    expect(body.token).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(body.token).not.toBe(previous);
    expect(body.url).toContain(body.token);

    // The slug rotated in place — still exactly one row for me.
    const count = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM friend_requests WHERE inviter_id = $1`,
      [me],
    );
    expect(count[0]?.n).toBe(1);

    // Old link is dead; the new link previews fine.
    const oldPreview = await friendRoutes.request(`/requests/${previous}`);
    expect(oldPreview.status).toBe(404);
    const newPreview = await friendRoutes.request(`/requests/${body.token}`);
    expect(newPreview.status).toBe(200);

    inviteToken = body.token;
  });

  it("the rotated link still works end-to-end (reusable as before)", async () => {
    // friend↔me already exists, so this re-accept is idempotent — but it must
    // still 200, proving the rotated slug accepts.
    const res = await friendRoutes.request(`/requests/${inviteToken}/accept`, {
      method: "POST",
      headers: authHeaders(friend),
    });
    expect(res.status).toBe(200);
    const count = await rows<{ n: number }>(`SELECT count(*)::int AS n FROM friendships`);
    expect(count[0]?.n).toBe(1);
  });
});

describe("GET /v1/friends", () => {
  it("lists my friends (both directions of the edge)", async () => {
    const mine = await friendRoutes.request("/", { headers: authHeaders(me) });
    expect(mine.status).toBe(200);
    const myBody = (await mine.json()) as { friends: { userId: string }[] };
    expect(myBody.friends.map((f) => f.userId)).toEqual([friend]);

    const theirs = await friendRoutes.request("/", { headers: authHeaders(friend) });
    const theirBody = (await theirs.json()) as { friends: { userId: string }[] };
    expect(theirBody.friends.map((f) => f.userId)).toEqual([me]);

    const strangers = await friendRoutes.request("/", { headers: authHeaders(stranger) });
    const strangerBody = (await strangers.json()) as { friends: unknown[] };
    expect(strangerBody.friends).toEqual([]);
  });

  it("carries avatarVersion: null without a picture, a hash that changes with it", async () => {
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
    await rows("UPDATE users SET avatar_key = NULL WHERE id = $1", [friend]);
  });
});

describe("leaderboard union (G2a acceptance)", () => {
  let sharedGameId: string;

  it("a friend's score appears in my leaderboard for a shared game — a non-friend's never does", async () => {
    sharedGameId = await addGame("https://globle-game.com/", me);
    await addGame("https://globle-game.com/", friend);
    await addGame("https://globle-game.com/", stranger);
    await postScore(sharedGameId, me, "🌎 Jun 10, 2026 🌍\n⬜🟧🟥🟩 = 4");
    await postScore(sharedGameId, friend, "🌎 Jun 10, 2026 🌍\n🟥🟩 = 2");
    await postScore(sharedGameId, stranger, "🌎 Jun 10, 2026 🌍\n🟩 = 1");

    const board = await leaderboard(sharedGameId, me);
    expect(board.entries.map((e) => e.userId).sort()).toEqual([me, friend].sort());
    expect(board.entries.find((e) => e.userId === friend)).toMatchObject({
      scoreValue: 2,
      rank: 1,
    });
    expect(board.entries.find((e) => e.userId === me)).toMatchObject({ scoreValue: 4, rank: 2 });
    expect(board.entries.map((e) => e.userId)).not.toContain(stranger);
  });

  it("the GET /v1/games standings block unions friends too (and never non-friends)", async () => {
    const res = await gameRoutes.request(`/?period=${PERIOD}`, { headers: authHeaders(me) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      games: {
        gameId: string;
        standings: { entries: { userId: string }[]; viewerHasPlayed: boolean };
      }[];
    };
    const shared = body.games.find((g) => g.gameId === sharedGameId);
    expect(shared?.standings.viewerHasPlayed).toBe(true);
    const visible = shared?.standings.entries.map((e) => e.userId) ?? [];
    expect(visible.sort()).toEqual([me, friend].sort());
    expect(visible).not.toContain(stranger);
  });
});

describe("GET /v1/games/discovery", () => {
  let friendOnlyGameId: string;

  it("returns a friend's game I haven't added, with the friends who play it — never a non-friend's", async () => {
    friendOnlyGameId = await addGame("https://www.nytimes.com/games/wordle/index.html", friend);
    await addGame("https://travle.earth/", stranger);

    const res = await discovery(me);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      games: { game: { id: string }; friends: { userId: string; displayName: string | null }[] }[];
    };
    expect(body.games.map((g) => g.game.id)).toEqual([friendOnlyGameId]);
    expect(body.games[0]?.friends).toEqual([{ userId: friend, displayName: "Friendly" }]);
    // The shared game (already in my list) and the stranger's game are absent.
  });

  it("?friend= filters to that friend's games", async () => {
    const res = await discovery(me, friend);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { games: { game: { id: string } }[] };
    expect(body.games.map((g) => g.game.id)).toEqual([friendOnlyGameId]);
  });

  it("?friend= 404s for a non-friend", async () => {
    const res = await discovery(me, stranger);
    expect(res.status).toBe(404);
  });

  it("?friend= 404s for a malformed id", async () => {
    const res = await discovery(me, "not-a-uuid");
    expect(res.status).toBe(404);
  });

  it("?users= ranks games across friends and friends-of-friends, and 404s a stranger", async () => {
    // `mutualUser` is friends with `friend` only — a friend-of-friend to `me`.
    const mutualUser = "00000000-0000-4000-8000-000000000016";
    await rows(
      `INSERT INTO users (id, email, display_name) VALUES ($1, 'mutual@example.com', 'Mutual')`,
      [mutualUser],
    );
    const [low, high] = friend < mutualUser ? [friend, mutualUser] : [mutualUser, friend];
    await rows(`INSERT INTO friendships (user_low, user_high) VALUES ($1, $2)`, [low, high]);
    const mutualGameId = await addGame("https://worldle.teuteuf.fr/", mutualUser);
    // The mutual also plays the friend-only game, so it ranks first (2 players).
    await addGame("https://www.nytimes.com/games/wordle/index.html", mutualUser);

    const res = await gameRoutes.request(`/discovery?users=${friend},${mutualUser}`, {
      headers: authHeaders(me),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      games: { game: { id: string }; friends: { userId: string }[] }[];
      friendGameCount?: number;
    };
    expect(body.games.map((g) => g.game.id)).toEqual([friendOnlyGameId, mutualGameId]);
    expect(body.games[0]?.friends.map((f) => f.userId).sort()).toEqual([friend, mutualUser].sort());
    expect(body.friendGameCount).toBeUndefined();

    // A stranger with no mutual friends is not a valid member of the set.
    const probe = await gameRoutes.request(`/discovery?users=${friend},${stranger}`, {
      headers: authHeaders(me),
    });
    expect(probe.status).toBe(404);
    const bad = await gameRoutes.request("/discovery?users=nope", { headers: authHeaders(me) });
    expect(bad.status).toBe(400);

    await rows(`DELETE FROM friendships WHERE user_low = $1 AND user_high = $2`, [low, high]);
    await rows(`DELETE FROM user_games WHERE user_id = $1`, [mutualUser]);
  });

  it("a user with no friends gets an empty list", async () => {
    const res = await discovery(stranger);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { games: unknown[] };
    expect(body.games).toEqual([]);
  });
});

describe("DELETE /v1/friends/:userId", () => {
  it("unfriending removes visibility everywhere (scores stay stored)", async () => {
    const shared = await rows<{ id: string }>(
      `SELECT id FROM games WHERE normalized_url = 'globle-game.com'`,
    );
    const sharedGameId = shared[0]?.id as string;

    const res = await friendRoutes.request(`/${friend}`, {
      method: "DELETE",
      headers: authHeaders(me),
    });
    expect(res.status).toBe(200);

    const list = await friendRoutes.request("/", { headers: authHeaders(me) });
    const listBody = (await list.json()) as { friends: unknown[] };
    expect(listBody.friends).toEqual([]);

    const board = await leaderboard(sharedGameId, me);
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
    const again = await friendRoutes.request(`/${friend}`, {
      method: "DELETE",
      headers: authHeaders(me),
    });
    expect(again.status).toBe(200);

    const self = await friendRoutes.request(`/${me}`, {
      method: "DELETE",
      headers: authHeaders(me),
    });
    expect(self.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Directed friend requests + mutuals + profiles (the social-features pass).
// These run after the share-link suite above; at this point there are NO
// friendship edges (everything was unfriended), one share-link row for `me`,
// and games/scores from the leaderboard tests.
// ---------------------------------------------------------------------------

// Extra users for the mutuals graph.
const alice = "00000000-0000-4000-8000-000000000021";
const bob = "00000000-0000-4000-8000-000000000022";
const dave = "00000000-0000-4000-8000-000000000023";

async function insertGraphUsers() {
  await rows(
    `INSERT INTO users (id, email, display_name) VALUES
       ($1, 'alice@example.com', 'Alice'),
       ($2, 'bob@example.com', 'Bob'),
       ($3, 'dave@example.com', 'Dave')
     ON CONFLICT (id) DO NOTHING`,
    [alice, bob, dave],
  );
}

async function addEdge(a: string, b: string) {
  const [lo, hi] = [a, b].sort() as [string, string];
  await rows(
    `INSERT INTO friendships (user_low, user_high) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [lo, hi],
  );
}

async function directedRowCount(): Promise<number> {
  const r = await rows<{ n: number }>(
    `SELECT count(*)::int AS n FROM friend_requests WHERE invitee_id IS NOT NULL`,
  );
  return r[0]?.n ?? 0;
}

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
    const res = await sendRequest(friend, me);
    expect(res.status).toBe(201);
    expect(await directedRowCount()).toBe(1);
  });

  it("a request carrying the target's play link forms the friendship at once", async () => {
    // `stranger` holds `me`'s play link (as a score-share recipient would).
    const playToken = await findOrCreateGameShareLink(me, PERIOD);
    const res = await friendRoutes.request("/requests", {
      method: "POST",
      headers: authHeaders(stranger),
      body: JSON.stringify({ userId: me, via: playToken }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { status: string; friend: { userId: string } | null };
    expect(body.status).toBe("accepted");
    expect(body.friend?.userId).toBe(me);
    const edges = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM friendships WHERE user_low = $1 AND user_high = $2`,
      [me < stranger ? me : stranger, me < stranger ? stranger : me],
    );
    expect(edges[0]?.n).toBe(1);
    // No pending row is left behind for either side.
    const pending = await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM friend_requests WHERE invitee_id IS NOT NULL
         AND ((inviter_id = $1 AND invitee_id = $2) OR (inviter_id = $2 AND invitee_id = $1))`,
      [me, stranger],
    );
    expect(pending[0]?.n).toBe(0);
    // Clean up so the later block-and-unfriend tests see the graph they expect.
    await rows(`DELETE FROM friendships WHERE user_low = $1 AND user_high = $2`, [
      me < stranger ? me : stranger,
      me < stranger ? stranger : me,
    ]);
  });

  it("a play link for someone else does not vouch — the request stays pending", async () => {
    const othersToken = await findOrCreateGameShareLink(friend, PERIOD);
    const res = await friendRoutes.request("/requests", {
      method: "POST",
      headers: authHeaders(stranger),
      body: JSON.stringify({ userId: me, via: othersToken }),
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { status: string }).status).toBe("pending");
    await rows(`DELETE FROM friend_requests WHERE inviter_id = $1 AND invitee_id = $2`, [
      stranger,
      me,
    ]);
  });

  it("rejects self-requests and unknown targets", async () => {
    const self = await sendRequest(me, me);
    expect(self.status).toBe(400);
    const unknown = await sendRequest(me, "00000000-0000-4000-8000-0000000000ff");
    expect(unknown.status).toBe(404);
  });

  it("share-link minting ignores directed rows", async () => {
    // `friend` has a directed row but no link row — minting must create a
    // fresh token, not reuse the directed request.
    const res = await friendRoutes.request("/invite", {
      method: "POST",
      headers: authHeaders(friend),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: string };
    expect(body.token).toMatch(/^[A-Za-z0-9]{8}$/);
    const linkRows = await rows<{ invitee_id: string | null }>(
      `SELECT invitee_id FROM friend_requests WHERE token = $1`,
      [body.token],
    );
    expect(linkRows[0]).toEqual({ invitee_id: null });
  });

  it("accepting forms the edge and consumes the request", async () => {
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

    expect(await directedRowCount()).toBe(0);
    const mine = await listRequests(me);
    expect(mine.inbound).toEqual([]);
    const list = await friendRoutes.request("/", { headers: authHeaders(me) });
    const listBody = (await list.json()) as { friends: { userId: string }[] };
    expect(listBody.friends.map((f) => f.userId)).toEqual([friend]);
  });

  it("accept 404s when nothing is pending", async () => {
    const res = await friendRoutes.request(`/requests/user/${stranger}/accept`, {
      method: "POST",
      headers: authHeaders(me),
    });
    expect(res.status).toBe(404);
  });

  it("sending to an existing friend returns accepted without a new row", async () => {
    const res = await sendRequest(me, friend);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; friend: { friendsSince: string } };
    expect(body.status).toBe("accepted");
    expect(body.friend.friendsSince).toBeTruthy();
    expect(await directedRowCount()).toBe(0);
  });

  it("deny silently deletes and the sender can re-request", async () => {
    const sent = await sendRequest(stranger, me);
    expect(sent.status).toBe(201);

    const deny = await friendRoutes.request(`/requests/user/${stranger}`, {
      method: "DELETE",
      headers: authHeaders(me),
    });
    expect(deny.status).toBe(200);
    expect(await directedRowCount()).toBe(0);

    // No edge was formed, and re-requesting works.
    const again = await sendRequest(stranger, me);
    expect(again.status).toBe(201);
    expect(await directedRowCount()).toBe(1);
  });

  it("the sender can cancel their own outbound request", async () => {
    const cancel = await friendRoutes.request(`/requests/user/${me}`, {
      method: "DELETE",
      headers: authHeaders(stranger),
    });
    expect(cancel.status).toBe(200);
    expect(await directedRowCount()).toBe(0);
  });

  it("cross-requests auto-accept", async () => {
    const first = await sendRequest(reuser, me);
    expect(first.status).toBe(201);

    const second = await sendRequest(me, reuser);
    expect(second.status).toBe(201);
    const body = (await second.json()) as { status: string; friend: { userId: string } };
    expect(body.status).toBe("accepted");
    expect(body.friend.userId).toBe(reuser);

    expect(await directedRowCount()).toBe(0);
    const list = await friendRoutes.request("/", { headers: authHeaders(me) });
    const listBody = (await list.json()) as { friends: { userId: string }[] };
    expect(listBody.friends.map((f) => f.userId).sort()).toEqual([friend, reuser].sort());
  });

  it("a share-link accept consumes a pending directed request", async () => {
    await insertGraphUsers();
    const sent = await sendRequest(dave, me);
    expect(sent.status).toBe(201);

    // Dave then opens my reusable link instead of waiting.
    const res = await friendRoutes.request(`/requests/${inviteToken}/accept`, {
      method: "POST",
      headers: authHeaders(dave),
    });
    expect(res.status).toBe(200);
    expect(await directedRowCount()).toBe(0);
    const mine = await listRequests(me);
    expect(mine.inbound).toEqual([]);
  });
});

describe("GET /v1/friends/mutuals", () => {
  it("ranks friends-of-friends by mutual count with named connectors", async () => {
    // My friends at this point: friend, reuser, dave.
    await addEdge(alice, friend);
    await addEdge(alice, reuser);
    await addEdge(bob, friend);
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
    await rows("UPDATE users SET avatar_key = NULL WHERE id = $1", [alice]);
    // Existing friends and the viewer never appear as candidates.
    const ids = body.mutuals.map((m) => m.userId);
    for (const known of [me, friend, reuser, dave]) expect(ids).not.toContain(known);
  });

  it("a user with no friends has no mutuals", async () => {
    const res = await friendRoutes.request("/mutuals", { headers: authHeaders(stranger) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { mutuals: unknown[] };
    expect(body.mutuals).toEqual([]);
  });
});

describe("GET /v1/friends/users/:userId — profile", () => {
  it("a friend's profile carries games with the period score + viewer overlap", async () => {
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
    const res = await friendRoutes.request(`/users/${me}`, { headers: authHeaders(me) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as FriendProfileResponse;
    expect(body.relationship).toBe("self");
    expect(Array.isArray(body.games)).toBe(true);
    expect(body.friends?.map((person) => person.userId)).toEqual([dave, friend, reuser]);
    expect(body.mutualFriends).toEqual([]);
  });

  it("a mutual's profile shows games but withholds scores", async () => {
    // Alice (not my friend) plays Globle — which I also have — and scored today.
    const globleId = await addGame("https://globle-game.com/", alice);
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
    const sent = await sendRequest(me, alice);
    expect(sent.status).toBe(201);

    const outbound = await friendRoutes.request(`/users/${alice}`, { headers: authHeaders(me) });
    expect(await outbound.json()).toMatchObject({ relationship: "outbound", friends: null });

    const inbound = await friendRoutes.request(`/users/${me}`, { headers: authHeaders(alice) });
    expect(await inbound.json()).toMatchObject({ relationship: "inbound", friends: null });

    // Clean up the pending request.
    const cancel = await friendRoutes.request(`/requests/user/${alice}`, {
      method: "DELETE",
      headers: authHeaders(me),
    });
    expect(cancel.status).toBe(200);
  });

  it("404s a stranger with no relationship and no mutuals (and bad ids)", async () => {
    const res = await friendRoutes.request(`/users/${stranger}`, { headers: authHeaders(me) });
    expect(res.status).toBe(404);

    const malformed = await friendRoutes.request("/users/not-a-uuid", {
      headers: authHeaders(me),
    });
    expect(malformed.status).toBe(404);

    const missing = await friendRoutes.request("/users/00000000-0000-4000-8000-0000000000fe", {
      headers: authHeaders(me),
    });
    expect(missing.status).toBe(404);
  });

  it("lets the real admin open a stranger's profile, as a stranger sees it", async () => {
    const admin = "00000000-0000-4000-8000-0000000000ad";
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
      await rows("DELETE FROM users WHERE id = $1", [admin]);
    }
  });

  it("hides blocked people in both directions, even through a shared friend", async () => {
    await rows("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2), ($3, $1)", [
      me,
      alice,
      bob,
    ]);
    try {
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
    } finally {
      await rows("DELETE FROM user_blocks WHERE blocker_id = $1 OR blocked_id = $1", [me]);
    }
  });

  it("a link vouches for a profile, never its friend list", async () => {
    const link = await findOrCreateGameShareLink(stranger, PERIOD);
    const res = await friendRoutes.request(`/users/${stranger}?via=${link}`, {
      headers: authHeaders(me),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ relationship: "none", friends: null });
  });

  it("revokes the list after unfriend even if a mutual still permits the profile", async () => {
    await addEdge(friend, reuser);
    try {
      const removed = await friendRoutes.request(`/${friend}`, {
        method: "DELETE",
        headers: authHeaders(me),
      });
      expect(removed.status).toBe(200);
      const res = await friendRoutes.request(`/users/${friend}`, { headers: authHeaders(me) });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ relationship: "none", friends: null });
    } finally {
      await addEdge(me, friend);
      await rows("DELETE FROM friendships WHERE user_low = $1 AND user_high = $2", [
        friend,
        reuser,
      ]);
    }
  });

  it("returns an empty list for yourself without friends, and requires authentication", async () => {
    const res = await friendRoutes.request(`/users/${stranger}`, {
      headers: authHeaders(stranger),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ relationship: "self", friends: [] });
    expect((await friendRoutes.request(`/users/${friend}`)).status).toBe(401);
  });

  it("rejects an invalid period", async () => {
    const res = await friendRoutes.request(`/users/${friend}?period=bad%20period!!`, {
      headers: authHeaders(me),
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /v1/friends/requests — recipient push", () => {
  const sender = "00000000-0000-4000-8000-000000000031";
  const recipient = "00000000-0000-4000-8000-000000000032";
  const anonymous = "00000000-0000-4000-8000-000000000033";

  beforeAll(async () => {
    await rows(
      `INSERT INTO users (id, email, display_name) VALUES
         ($1, 'sender@example.com', 'Sendy'),
         ($2, 'recipient@example.com', 'Recip'),
         ($3, 'anon@example.com', NULL)`,
      [sender, recipient, anonymous],
    );
    await rows(
      `INSERT INTO push_tokens (user_id, expo_push_token, platform, timezone) VALUES
         ($1, 'ExponentPushToken[recip-a]', 'ios', 'UTC'),
         ($1, 'ExponentPushToken[recip-b]', 'ios', 'UTC')`,
      [recipient],
    );
  });

  it("pushes every device of the recipient on a fresh request, once", async () => {
    sendExpoPushMessages.mockClear();
    const res = await sendRequest(sender, recipient);
    expect(res.status).toBe(201);
    expect(sendExpoPushMessages).toHaveBeenCalledTimes(1);
    const messages = sendExpoPushMessages.mock.calls[0]?.[0];
    expect(messages).toEqual(
      ["ExponentPushToken[recip-a]", "ExponentPushToken[recip-b]"].map((to) => ({
        recipientId: recipient,
        to,
        title: "New friend request",
        body: "Sendy wants to be friends on HighScore",
        data: { kind: "friend_request", userId: sender, url: "highscore:///friends" }, // v2 is off for this recipient
        sound: "default",
      })),
    );

    // A duplicate send no-ops on the unique index and must not re-push.
    const again = await sendRequest(sender, recipient);
    expect(again.status).toBe(201);
    expect(sendExpoPushMessages).toHaveBeenCalledTimes(1);
  });

  it("falls back to 'Someone' for a sender with no display name", async () => {
    sendExpoPushMessages.mockClear();
    const res = await sendRequest(anonymous, recipient);
    expect(res.status).toBe(201);
    expect(sendExpoPushMessages.mock.calls[0]?.[0][0]).toMatchObject({
      body: "Someone wants to be friends on HighScore",
    });
  });

  it("skips the push when the recipient has no registered device", async () => {
    sendExpoPushMessages.mockClear();
    const res = await sendRequest(anonymous, sender);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ status: "pending", friend: null });
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
  });

  it("still answers 201 when the push helper throws", async () => {
    // Clear both directions so this send inserts a fresh pending row.
    await rows(`DELETE FROM friend_requests WHERE inviter_id IN ($1, $2)`, [sender, recipient]);
    sendExpoPushMessages.mockClear();
    sendExpoPushMessages.mockRejectedValueOnce(new Error("expo down"));
    const res = await sendRequest(sender, recipient);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ status: "pending", friend: null });
    expect(sendExpoPushMessages).toHaveBeenCalledTimes(1);
  });
});
