// Challenge links (`/c/:token`, pokes v2) and the friend-news rules around them,
// against in-memory PGlite with the real migrations: mint/reuse, resolve
// (public vs signed-in, the score only while the day is current, blocks),
// `instant` at the day and use limits, join inside and outside them (including
// the race for the last use), `requested_by` / `source` on every path that
// forms a friendship, the accepted push, both states of the old-link rule,
// signup attribution and account deletion. The app is built for real so the
// mint route's mount behind `gameRoutes` is exercised too.

import { existsSync, readdirSync } from "node:fs";
import { join as joinPath } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "../../lib/config.js";
import { todayPeriodKey } from "../../lib/gameShapes.js";
import { findOrCreateGameShareLink } from "../../lib/gameShareLinks.js";
import { signSession } from "../../lib/session.js";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../../db/client.js", () => ({ getDb: () => testDb }));

// `POKES_V2_PUBLIC` flips the gate and the old-link rule; tests drive both states.
const flags = vi.hoisted(() => ({ public: false }));
vi.mock("@workshop/shared/constants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@workshop/shared/constants")>();
  return {
    ...actual,
    get POKES_V2_PUBLIC() {
      return flags.public;
    },
  };
});

// Never reach Expo: every push goes through this recorder.
type Pushed = { to: string; title: string; body: string; data?: Record<string, unknown> };
const { sendExpoPushMessages } = vi.hoisted(() => ({
  sendExpoPushMessages: vi.fn(async (messages: { to: string }[]) => ({
    sent: messages.length,
    failed: 0,
    prunedTokens: [] as string[],
    outcomes: messages.map((m) => ({ to: m.to, status: "ok" as const })),
  })),
}));
vi.mock("../../lib/expoPush.js", () => ({ sendExpoPushMessages }));

// The card draws the game's icon from the icon cache; these games have no
// site, so the cache is a stub a test fills in.
const icons = vi.hoisted(() => ({
  byGame: new Map<string, { contentType: string; body: Buffer }>(),
}));
vi.mock("../../lib/gameIcons.js", () => ({
  readGameIcon: async (gameId: string) => icons.byGame.get(gameId) ?? null,
}));

import { buildApp } from "../../app.js";
import { deleteUserAccount } from "../../lib/accountDeletion.js";
import {
  challengeLinkUrl,
  oldLinksSendRequests,
  resolveVouchOwner,
} from "../../lib/challengeLinks.js";
import { putImageObject } from "../../lib/imageStorage.js";
import { readImageDimensions } from "../../lib/link-preview/image-validation.js";
import { dbLinkOwnerLookup, resolveSignupAttribution } from "../../lib/signupAttribution.js";

const ADMIN_EMAIL = "joshlebed@gmail.com"; // the one admin address (lib/admin.ts)
let seq = 0;

/** The response fields these tests read; everything else is compared whole. */
type Body = Record<string, unknown> & {
  token?: string;
  url?: string;
  status?: string;
  viewer?: { isSelf?: boolean };
  instant?: boolean;
};

function pushes(): Pushed[] {
  return sendExpoPushMessages.mock.calls.flatMap((call) => call[0] as unknown as Pushed[]);
}

function headers(asUser?: string): Record<string, string> {
  return {
    ...(asUser ? { Authorization: `Bearer ${signSession(asUser)}` } : {}),
    "Content-Type": "application/json",
    "X-Workshop-Client": "highscore",
    "X-Workshop-Platform": "ios",
    "X-Workshop-App-Version": "1.3.0",
  };
}

async function call(method: string, path: string, asUser?: string, body?: unknown) {
  const res = await buildApp().request(path, {
    method,
    headers: headers(asUser),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Body };
}

async function rows<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  return (await client.query<T>(query, params)).rows;
}

/** A fresh user with a push token, so every push has somewhere to go. */
async function user(name: string, email?: string): Promise<string> {
  seq += 1;
  const id = `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  await rows("INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)", [
    id,
    email ?? `u${seq}@example.test`,
    name,
  ]);
  await rows(
    "INSERT INTO push_tokens (expo_push_token, user_id, platform, timezone) VALUES ($1, $2, 'ios', 'UTC')",
    [`ExponentPushToken[t${seq}]`, id],
  );
  return id;
}

async function game(title: string, extra: { scoreUnit?: string } = {}): Promise<string> {
  seq += 1;
  const [row] = await rows<{ id: string }>(
    `INSERT INTO games (title, url, normalized_url, score_unit) VALUES ($1, $2, $3, $4) RETURNING id`,
    [title, `https://g${seq}.example`, `g${seq}.example`, extra.scoreUnit ?? null],
  );
  return row?.id ?? "";
}

async function befriend(a: string, b: string) {
  const [low, high] = a < b ? [a, b] : [b, a];
  await rows("INSERT INTO friendships (user_low, user_high) VALUES ($1, $2)", [low, high]);
}

async function edge(a: string, b: string) {
  const [low, high] = a < b ? [a, b] : [b, a];
  const [row] = await rows<{ requested_by: string | null; source: string | null }>(
    "SELECT requested_by, source FROM friendships WHERE user_low = $1 AND user_high = $2",
    [low, high],
  );
  return row ?? null;
}

async function mint(gameId: string, asUser: string, periodKey = todayPeriodKey()) {
  return call("POST", `/v1/games/${gameId}/challenge-link`, asUser, { periodKey });
}

/** Mint as a v2 sender (public on for the call) and return the token. */
async function mintToken(gameId: string, asUser: string, periodKey = todayPeriodKey()) {
  const before = flags.public;
  flags.public = true;
  const res = await mint(gameId, asUser, periodKey);
  flags.public = before;
  expect([200, 201]).toContain(res.status);
  return res.body.token as string;
}

const resolve = (token: string, asUser?: string) =>
  call("GET", `/v1/challenge-links/${token}`, asUser);
const join = (token: string, asUser: string) =>
  call("POST", `/v1/challenge-links/${token}/join`, asUser);

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);
  process.env.LOG_LEVEL = "error";
  resetConfigForTesting();
  const pglite = new PGlite();
  testDb = drizzle(pglite);
  await migrate(testDb, { migrationsFolder: "./drizzle" });
}, 60_000);

beforeEach(() => {
  flags.public = false;
  sendExpoPushMessages.mockClear();
});

describe("POST /v1/games/:id/challenge-link (mint)", () => {
  it("is admin-only until the switch, then open to anyone", async () => {
    const player = await user("Pat Player");
    const admin = await user("Ada Admin", ADMIN_EMAIL);
    const g = await game("MapTap");

    expect((await mint(g, player)).status).toBe(404);

    const first = await mint(g, admin);
    expect(first.status).toBe(201);
    expect(first.body.token).toMatch(/^[A-Za-z0-9]{8}$/);
    expect(first.body.url).toBe(`http://localhost:8082/c/${first.body.token}`);
    expect(challengeLinkUrl("abc", false)).toBe("https://highscore.live/c/abc");

    flags.public = true;
    expect((await mint(g, player)).status).toBe(201);
  });

  it("reuses one link per (challenger, game, day), needs no score, and stamps the origin", async () => {
    flags.public = true;
    const me = await user("Mia Minter");
    const g = await game("Daily Tens");
    const a = await mint(g, me);
    const b = await mint(g, me);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.token).toBe(a.body.token);
    const stored = await rows(
      "SELECT client, platform, app_version FROM challenge_links WHERE challenger_id = $1",
      [me],
    );
    expect(stored).toEqual([{ client: "highscore", platform: "ios", app_version: "1.3.0" }]);
    // Another game is another link.
    expect((await mint(await game("Other"), me)).body.token).not.toBe(a.body.token);
  });

  it("refuses a day that is not current, an unknown game, and a signed-out caller", async () => {
    flags.public = true;
    const me = await user("Ned Nope");
    const g = await game("Old");
    expect((await mint(g, me, "2020-01-01")).status).toBe(400);
    expect((await mint("00000000-0000-4000-8000-00000000ffff", me)).status).toBe(404);
    const anon = await call("POST", `/v1/games/${g}/challenge-link`, undefined, {
      periodKey: todayPeriodKey(),
    });
    expect(anon.status).toBe(401);
  });
});

describe("GET /v1/challenge-links/:token (resolve)", () => {
  it("gives a signed-out visitor the public part, with the live score formatted", async () => {
    const challenger = await user("Cora Challenger");
    const g = await game("City Clock", { scoreUnit: "seconds" });
    const token = await mintToken(g, challenger);

    let res = await resolve(token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      token,
      challenger: { userId: challenger, displayName: "Cora Challenger", avatarVersion: null },
      game: { id: g, title: "City Clock", scoreUnit: "seconds" },
      periodKey: todayPeriodKey(),
      current: true,
      score: null,
      challengerPlayed: false,
      instant: true,
    });
    expect(res.body.viewer).toBeUndefined();

    await rows(
      `INSERT INTO game_scores (game_id, user_id, period_key, score_raw, score_value)
       VALUES ($1, $2, $3, '0:42', 42)`,
      [g, challenger, todayPeriodKey()],
    );
    res = await resolve(token);
    expect(res.body.score).toEqual({ value: 42, display: "0:42" });
    expect(res.body.challengerPlayed).toBe(true);
  });

  it("drops the score once the link's day is over, but keeps opening", async () => {
    const challenger = await user("Otto Old");
    const g = await game("Past Game");
    const token = await mintToken(g, challenger);
    await rows(
      `INSERT INTO game_scores (game_id, user_id, period_key, score_raw, score_value)
       VALUES ($1, $2, '2020-01-01', '937', 937)`,
      [g, challenger],
    );
    await rows("UPDATE challenge_links SET period_key = '2020-01-01' WHERE token = $1", [token]);
    const res = await resolve(token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ current: false, score: null, challengerPlayed: false });
  });

  it("adds viewer flags for a signed-in viewer and 404s a block either way", async () => {
    const challenger = await user("Vera Viewed");
    const friend = await user("Finn Friend");
    const stranger = await user("Sid Stranger");
    const blocked = await user("Bea Blocked");
    const g = await game("Viewer Game");
    await befriend(challenger, friend);
    await rows("INSERT INTO user_games (user_id, game_id) VALUES ($1, $2)", [friend, g]);
    await rows("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)", [
      challenger,
      blocked,
    ]);
    await rows("INSERT INTO friend_requests (inviter_id, invitee_id) VALUES ($1, $2)", [
      stranger,
      challenger,
    ]);
    const token = await mintToken(g, challenger);

    expect((await resolve(token, friend)).body.viewer).toEqual({
      isSelf: false,
      isFriend: true,
      hasGame: true,
      requestPending: false,
    });
    expect((await resolve(token, stranger)).body.viewer).toEqual({
      isSelf: false,
      isFriend: false,
      hasGame: false,
      requestPending: true,
    });
    expect((await resolve(token, challenger)).body.viewer?.isSelf).toBe(true);
    expect((await resolve(token, blocked)).status).toBe(404);
    // The public part is not viewer-gated.
    expect((await resolve(token)).status).toBe(200);
    expect((await resolve("nope1234")).status).toBe(404);
  });

  it("reports `instant` false after the day limit and after the use limit", async () => {
    const challenger = await user("Lim Limits");
    const g = await game("Limit Game");
    const token = await mintToken(g, challenger);
    expect((await resolve(token)).body.instant).toBe(true);

    await rows(
      "UPDATE challenge_links SET created_at = now() - interval '7 days 1 minute' WHERE token = $1",
      [token],
    );
    expect((await resolve(token)).body.instant).toBe(false);
    await rows("UPDATE challenge_links SET created_at = now() WHERE token = $1", [token]);

    const [link] = await rows<{ id: string }>("SELECT id FROM challenge_links WHERE token = $1", [
      token,
    ]);
    for (let i = 0; i < 9; i++) {
      const joiner = await user(`Joiner ${i}`);
      await rows(
        "INSERT INTO challenge_link_joins (link_id, user_id, friendship_created) VALUES ($1, $2, true)",
        [link?.id, joiner],
      );
    }
    // Requests are not uses.
    await rows(
      "INSERT INTO challenge_link_joins (link_id, user_id, friendship_created) VALUES ($1, $2, false)",
      [link?.id, await user("Requester")],
    );
    expect((await resolve(token)).body.instant).toBe(true);
    await rows(
      "INSERT INTO challenge_link_joins (link_id, user_id, friendship_created) VALUES ($1, $2, true)",
      [link?.id, await user("Tenth")],
    );
    expect((await resolve(token)).body.instant).toBe(false);
  });
});

describe("POST /v1/challenge-links/:token/join", () => {
  it("inside the limits: friends at once, pending cleared, use recorded, milestones, a push", async () => {
    const challenger = await user("Jo Challenger");
    const joiner = await user("Kai Joiner");
    const g = await game("Join Game");
    const token = await mintToken(g, challenger);
    await rows("INSERT INTO friend_requests (inviter_id, invitee_id) VALUES ($1, $2)", [
      challenger,
      joiner,
    ]);

    const res = await join(token, joiner);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: "accepted",
      instant: true,
      friend: { userId: challenger, displayName: "Jo Challenger" },
    });
    expect(await edge(challenger, joiner)).toEqual({
      requested_by: joiner,
      source: "challenge_link",
    });
    expect(
      await rows("SELECT 1 FROM friend_requests WHERE invitee_id IS NOT NULL AND inviter_id = $1", [
        challenger,
      ]),
    ).toEqual([]);
    expect(
      await rows("SELECT friendship_created, client FROM challenge_link_joins WHERE user_id = $1", [
        joiner,
      ]),
    ).toEqual([{ friendship_created: true, client: "highscore" }]);
    const milestones = await rows<{ user_id: string; key: string }>(
      "SELECT user_id, key FROM user_milestones WHERE key = 'first_friend' AND user_id IN ($1, $2) ORDER BY user_id",
      [challenger, joiner],
    );
    expect(milestones).toHaveLength(2);
    // It never adds the game.
    expect(await rows("SELECT 1 FROM user_games WHERE user_id = $1", [joiner])).toEqual([]);
    expect(pushes()).toEqual([
      expect.objectContaining({
        title: "Kai Joiner joined through your Join Game challenge",
        body: "You're friends now",
        data: {
          kind: "link_joined",
          userId: joiner,
          gameId: g,
          url: `highscore:///friends/${joiner}`,
        },
      }),
    ]);

    // Idempotent: already friends, nothing more written or pushed.
    sendExpoPushMessages.mockClear();
    const again = await join(token, joiner);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ status: "accepted", instant: false });
    expect(
      await rows("SELECT 1 FROM challenge_link_joins WHERE user_id = $1", [joiner]),
    ).toHaveLength(1);
    expect(pushes()).toEqual([]);
  });

  it("refuses your own link and 404s a blocked joiner", async () => {
    const challenger = await user("Own Link");
    const blocked = await user("Blocked Joiner");
    const token = await mintToken(await game("Own Game"), challenger);
    await rows("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)", [
      blocked,
      challenger,
    ]);
    expect((await join(token, challenger)).status).toBe(400);
    expect((await join(token, blocked)).status).toBe(404);
    expect((await join("nope1234", blocked)).status).toBe(404);
  });

  it("outside the limits: an ordinary friend request, recorded as a non-use", async () => {
    const challenger = await user("Old Link");
    const joiner = await user("Late Joiner");
    const token = await mintToken(await game("Late Game"), challenger);
    await rows(
      "UPDATE challenge_links SET created_at = now() - interval '8 days' WHERE token = $1",
      [token],
    );
    const res = await join(token, joiner);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ status: "pending", friend: null, instant: false });
    expect(await edge(challenger, joiner)).toBeNull();
    expect(
      await rows("SELECT 1 FROM friend_requests WHERE inviter_id = $1 AND invitee_id = $2", [
        joiner,
        challenger,
      ]),
    ).toHaveLength(1);
    expect(
      await rows("SELECT friendship_created FROM challenge_link_joins WHERE user_id = $1", [
        joiner,
      ]),
    ).toEqual([{ friendship_created: false }]);
    expect(pushes()).toEqual([
      expect.objectContaining({
        title: "New friend request",
        data: { kind: "friend_request", userId: joiner, url: "highscore:///friends" }, // v2 is off for this recipient
      }),
    ]);
  });

  it("outside the limits, a request the challenger already sent is accepted (source request)", async () => {
    const challenger = await user("Asked First");
    const joiner = await user("Asked Second");
    const token = await mintToken(await game("Cross Game"), challenger);
    await rows(
      "UPDATE challenge_links SET created_at = now() - interval '8 days' WHERE token = $1",
      [token],
    );
    await rows("INSERT INTO friend_requests (inviter_id, invitee_id) VALUES ($1, $2)", [
      challenger,
      joiner,
    ]);
    const res = await join(token, joiner);
    expect(res.body).toMatchObject({ status: "accepted", instant: false });
    expect(await edge(challenger, joiner)).toEqual({ requested_by: challenger, source: "request" });
    expect(pushes()).toEqual([
      expect.objectContaining({
        title: "Asked Second accepted your friend request",
        data: { kind: "friend_accepted", userId: joiner, url: `highscore:///friends/${joiner}` },
      }),
    ]);
  });

  it("someone removed after an instant join cannot re-add themselves through the link", async () => {
    const challenger = await user("Remover");
    const joiner = await user("Removed");
    const token = await mintToken(await game("Remove Game"), challenger);
    expect((await join(token, joiner)).body.status).toBe("accepted");
    const [low, high] = challenger < joiner ? [challenger, joiner] : [joiner, challenger];
    await rows("DELETE FROM friendships WHERE user_low = $1 AND user_high = $2", [low, high]);
    expect((await join(token, joiner)).body.status).toBe("pending");
  });

  it("two people racing for the tenth use: only one gets in", async () => {
    const challenger = await user("Racer Link");
    const token = await mintToken(await game("Race Game"), challenger);
    const [link] = await rows<{ id: string }>("SELECT id FROM challenge_links WHERE token = $1", [
      token,
    ]);
    for (let i = 0; i < 9; i++) {
      await rows(
        "INSERT INTO challenge_link_joins (link_id, user_id, friendship_created) VALUES ($1, $2, true)",
        [link?.id, await user(`Early ${i}`)],
      );
    }
    const a = await user("Racer A");
    const b = await user("Racer B");
    const [ra, rb] = await Promise.all([join(token, a), join(token, b)]);
    expect([ra.body.status, rb.body.status].sort()).toEqual(["accepted", "pending"]);
    const [uses] = await rows<{ n: number }>(
      "SELECT count(*)::int AS n FROM challenge_link_joins WHERE link_id = $1 AND friendship_created",
      [link?.id],
    );
    expect(uses?.n).toBe(10);
  });
});

describe("friend-request news: requested_by, source and the accepted push", () => {
  it("accepting a directed request records the requester and tells them", async () => {
    const asker = await user("Ari Asker");
    const accepter = await user("Ace Accepter");
    expect((await call("POST", "/v1/friends/requests", asker, { userId: accepter })).status).toBe(
      201,
    );
    sendExpoPushMessages.mockClear();
    const res = await call("POST", `/v1/friends/requests/user/${asker}/accept`, accepter);
    expect(res.status).toBe(200);
    expect(await edge(asker, accepter)).toEqual({ requested_by: asker, source: "request" });
    expect(pushes()).toEqual([
      expect.objectContaining({
        to: expect.any(String),
        title: "Ace Accepter accepted your friend request",
        body: "See what they play",
        data: {
          kind: "friend_accepted",
          userId: accepter,
          url: `highscore:///friends/${accepter}`,
        },
      }),
    ]);
  });

  it("two people requesting each other: requested_by is whoever asked first", async () => {
    const first = await user("First Asker");
    const second = await user("Second Asker");
    await call("POST", "/v1/friends/requests", first, { userId: second });
    sendExpoPushMessages.mockClear();
    const res = await call("POST", "/v1/friends/requests", second, { userId: first });
    expect(res.body.status).toBe("accepted");
    expect(await edge(first, second)).toEqual({ requested_by: first, source: "request" });
    expect(pushes().map((p) => p.data?.kind)).toEqual(["friend_accepted"]);
  });

  it("before the switch: an invite link and a play link form the friendship at once", async () => {
    const inviter = await user("Ivy Inviter");
    const opener = await user("Oli Opener");
    const invite = await call("POST", "/v1/friends/invite", inviter);
    const accept = await call("POST", `/v1/friends/requests/${invite.body.token}/accept`, opener);
    expect(accept.status).toBe(200);
    expect(accept.body.status).toBe("accepted");
    expect(await edge(inviter, opener)).toEqual({ requested_by: opener, source: "invite_link" });

    const sharer = await user("Sam Sharer");
    const holder = await user("Hal Holder");
    const play = await findOrCreateGameShareLink(sharer, todayPeriodKey());
    const sent = await call("POST", "/v1/friends/requests", holder, { userId: sharer, via: play });
    expect(sent.body.status).toBe("accepted");
    expect(await edge(sharer, holder)).toEqual({ requested_by: holder, source: "play_link" });
  });

  it("after the switch: an expired invite and a play link send ordinary requests", async () => {
    expect(oldLinksSendRequests()).toBe(false);
    flags.public = true;
    expect(oldLinksSendRequests()).toBe(true);

    const inviter = await user("Ivo Inviter");
    const opener = await user("Ora Opener");
    const invite = await call("POST", "/v1/friends/invite", inviter);
    await rows(
      "UPDATE friend_requests SET created_at = now() - interval '7 days' WHERE token = $1",
      [invite.body.token],
    );
    // JS from before v2 sends no `pending=1` and reads any 2xx as "friends
    // now": it gets a refusal it shows as-is, and the request is still sent.
    const legacy = await call("POST", `/v1/friends/requests/${invite.body.token}/accept`, opener);
    expect(legacy.status).toBe(409);
    expect(JSON.stringify(legacy.body)).toContain(
      "Friend request sent. You'll see each other's scores once Ivo Inviter accepts.",
    );
    expect(await edge(inviter, opener)).toBeNull();

    const accept = await call(
      "POST",
      `/v1/friends/requests/${invite.body.token}/accept?pending=1`,
      opener,
    );
    expect(accept.status).toBe(200);
    // A v2 client: `friend` with a `friendsSince` (the request's time), plus `status`.
    expect(accept.body).toEqual({
      friend: {
        userId: inviter,
        displayName: "Ivo Inviter",
        avatarVersion: null,
        friendsSince: expect.any(String),
      },
      status: "pending",
    });
    expect(await edge(inviter, opener)).toBeNull();
    expect(
      await rows("SELECT 1 FROM friend_requests WHERE inviter_id = $1 AND invitee_id = $2", [
        opener,
        inviter,
      ]),
    ).toHaveLength(1);

    const sharer = await user("Sue Sharer");
    const holder = await user("Hugo Holder");
    const play = await findOrCreateGameShareLink(sharer, todayPeriodKey());
    const sent = await call("POST", "/v1/friends/requests", holder, { userId: sharer, via: play });
    expect(sent.body).toEqual({ status: "pending", friend: null });
    expect(await edge(sharer, holder)).toBeNull();
    // The play token still vouches the holder in to see the sharer's profile.
    expect((await call("GET", `/v1/friends/users/${sharer}?via=${play}`, holder)).status).toBe(200);
  });
});

describe("challenge tokens vouch for the challenger's profile", () => {
  it("in and out of the limits, for that challenger only", async () => {
    const challenger = await user("Pia Profile");
    const holder = await user("Hank Holder");
    const other = await user("Oscar Other");
    const token = await mintToken(await game("Profile Game"), challenger);
    expect((await call("GET", `/v1/friends/users/${challenger}`, holder)).status).toBe(404);
    expect((await call("GET", `/v1/friends/users/${challenger}?via=${token}`, holder)).status).toBe(
      200,
    );
    await rows(
      "UPDATE challenge_links SET created_at = now() - interval '30 days' WHERE token = $1",
      [token],
    );
    expect((await call("GET", `/v1/friends/users/${challenger}?via=${token}`, holder)).status).toBe(
      200,
    );
    expect((await call("GET", `/v1/friends/users/${other}?via=${token}`, holder)).status).toBe(404);
    expect(await resolveVouchOwner(token)).toBe(challenger);
  });

  it("a general friend invite token vouches its inviter's profile too, never a block", async () => {
    const inviter = await user("Ivo Inviter");
    const holder = await user("Hal Holder");
    const other = await user("Ola Other");
    const token = "inviteTok1234567";
    await rows("INSERT INTO friend_requests (inviter_id, token) VALUES ($1, $2)", [inviter, token]);
    expect((await call("GET", `/v1/friends/users/${inviter}`, holder)).status).toBe(404);
    expect((await call("GET", `/v1/friends/users/${inviter}?via=${token}`, holder)).status).toBe(
      200,
    );
    expect((await call("GET", `/v1/friends/users/${other}?via=${token}`, holder)).status).toBe(404);
    expect(await resolveVouchOwner(token)).toBe(inviter);
    await rows("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)", [
      inviter,
      holder,
    ]);
    expect((await call("GET", `/v1/friends/users/${inviter}?via=${token}`, holder)).status).toBe(
      404,
    );
  });
});

describe("friend invites use the challenge-link limits", () => {
  it("adds immediately, clears pending requests, records milestones, and never adds games", async () => {
    flags.public = true;
    const owner = await user("Invite Owner");
    const recipient = await user("Invite Recipient");
    const { body: invite } = await call("POST", "/v1/friends/invite", owner);
    expect(
      (await call("GET", `/v1/friends/requests/${invite.token}`, recipient)).body.instant,
    ).toBe(true);
    await call("POST", "/v1/friends/requests", recipient, { userId: owner });
    const path = `/v1/friends/requests/${invite.token}/accept?pending=1`;
    expect((await call("POST", path, recipient)).body.status).toBe("accepted");
    expect(await edge(owner, recipient)).toEqual({
      requested_by: recipient,
      source: "invite_link",
    });
    expect((await call("POST", path, recipient)).body.status).toBe("accepted");
    expect(
      await rows("SELECT 1 FROM friend_invite_joins WHERE token = $1", [invite.token]),
    ).toHaveLength(1);
    expect(
      await rows("SELECT 1 FROM friend_requests WHERE inviter_id = $1 AND invitee_id = $2", [
        recipient,
        owner,
      ]),
    ).toHaveLength(0);
    expect(
      await rows("SELECT 1 FROM user_milestones WHERE user_id = $1 AND key = 'first_friend'", [
        recipient,
      ]),
    ).toHaveLength(1);
    expect(await rows("SELECT 1 FROM user_games WHERE user_id = $1", [recipient])).toHaveLength(0);
    await deleteUserAccount(recipient);
    expect(
      await rows("SELECT 1 FROM friend_invite_joins WHERE token = $1", [invite.token]),
    ).toHaveLength(0);
  });

  it("admits only one of two recipients racing for the tenth use", async () => {
    flags.public = true;
    const owner = await user("Invite Race Owner");
    const { body: invite } = await call("POST", "/v1/friends/invite", owner);
    const path = `/v1/friends/requests/${invite.token}/accept?pending=1`;
    for (let i = 0; i < 9; i++) {
      expect((await call("POST", path, await user(`Invite Early ${i}`))).body.status).toBe(
        "accepted",
      );
    }
    const a = await user("Invite Racer A");
    const b = await user("Invite Racer B");
    expect((await call("GET", `/v1/friends/requests/${invite.token}`, a)).body.instant).toBe(true);
    const results = await Promise.all([call("POST", path, a), call("POST", path, b)]);
    expect(results.map((r) => r.body.status).sort()).toEqual(["accepted", "pending"]);
    expect((await call("GET", `/v1/friends/requests/${invite.token}`)).body.instant).toBe(false);
    expect(
      await rows("SELECT 1 FROM friend_invite_joins WHERE token = $1 AND friendship_created", [
        invite.token,
      ]),
    ).toHaveLength(10);
  });

  it("expires at seven days, and a reset starts a new window without changing the stable row", async () => {
    flags.public = true;
    const owner = await user("Invite Age Owner");
    const recipient = await user("Invite Age Recipient");
    const { body: invite } = await call("POST", "/v1/friends/invite", owner);
    await rows(
      "UPDATE friend_requests SET created_at = now() - interval '6 days 23 hours' WHERE token = $1",
      [invite.token],
    );
    expect(
      (await call("GET", `/v1/friends/requests/${invite.token}`, recipient)).body.instant,
    ).toBe(true);
    await rows(
      "UPDATE friend_requests SET created_at = now() - interval '7 days' WHERE token = $1",
      [invite.token],
    );
    expect(
      (await call("GET", `/v1/friends/requests/${invite.token}`, recipient)).body.instant,
    ).toBe(false);
    expect(
      (await call("POST", `/v1/friends/requests/${invite.token}/accept?pending=1`, recipient)).body
        .status,
    ).toBe("pending");
    const reset = await call("POST", "/v1/friends/invite/reset", owner);
    expect((await call("GET", `/v1/friends/requests/${invite.token}`)).status).toBe(404);
    expect(
      (await call("GET", `/v1/friends/requests/${reset.body.token}`, recipient)).body.instant,
    ).toBe(true);
    expect(
      (await call("POST", `/v1/friends/requests/${reset.body.token}/accept?pending=1`, recipient))
        .body.status,
    ).toBe("accepted");
    expect((await call("POST", "/v1/friends/invite", owner)).body.token).toBe(reset.body.token);
  });

  it("removed recipients cannot re-add through the same, reset, or challenge link", async () => {
    flags.public = true;
    const owner = await user("Invite Removal Owner");
    const recipient = await user("Invite Removal Recipient");
    const { body: invite } = await call("POST", "/v1/friends/invite", owner);
    const path = `/v1/friends/requests/${invite.token}/accept?pending=1`;
    expect((await call("POST", path, recipient)).body.status).toBe("accepted");
    await call("DELETE", `/v1/friends/${recipient}`, owner);
    expect(await edge(owner, recipient)).toBeNull();
    expect(
      (await call("GET", `/v1/friends/requests/${invite.token}`, recipient)).body.instant,
    ).toBe(false);
    expect((await call("POST", path, recipient)).body.status).toBe("pending");
    const reset = await call("POST", "/v1/friends/invite/reset", owner);
    expect(
      (await call("GET", `/v1/friends/requests/${reset.body.token}`, recipient)).body.instant,
    ).toBe(false);
    expect(
      (await call("POST", `/v1/friends/requests/${reset.body.token}/accept?pending=1`, recipient))
        .body.status,
    ).toBe("pending");
    const challenge = await mintToken(await game("Removal Game"), owner);
    expect((await join(challenge, recipient)).body.status).toBe("pending");
    expect(await edge(owner, recipient)).toBeNull();
  });

  it("a challenge-link removal cannot be bypassed with an invite; self and blocks remain refused", async () => {
    flags.public = true;
    const owner = await user("Challenge Removal Owner");
    const recipient = await user("Challenge Removal Recipient");
    const challenge = await mintToken(await game("Removal Other Game"), owner);
    await join(challenge, recipient);
    await call("DELETE", `/v1/friends/${recipient}`, owner);
    const { body: invite } = await call("POST", "/v1/friends/invite", owner);
    const path = `/v1/friends/requests/${invite.token}/accept?pending=1`;
    expect(
      (await call("GET", `/v1/friends/requests/${invite.token}`, recipient)).body.instant,
    ).toBe(false);
    expect((await call("POST", path, recipient)).body.status).toBe("pending");
    expect((await call("POST", path, owner)).status).toBe(400);
    await rows("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)", [
      recipient,
      owner,
    ]);
    expect((await call("GET", `/v1/friends/requests/${invite.token}`, recipient)).status).toBe(404);
    expect((await call("POST", path, recipient)).status).toBe(404);
    expect(await edge(owner, recipient)).toBeNull();
  });
});

describe("signup attribution", () => {
  it("a new account holding a challenge token is `challenge_link`, referred by the challenger", async () => {
    const challenger = await user("Ref Challenger");
    const newbie = await user("New Comer");
    const token = await mintToken(await game("Attr Game"), challenger);
    expect(
      await resolveSignupAttribution(
        { challengeLinkToken: token, gameShareToken: "zzzzzzzz" },
        newbie,
        dbLinkOwnerLookup(testDb as never),
      ),
    ).toEqual({
      source: "challenge_link",
      referredByUserId: challenger,
      context: { linkResolved: true },
    });
  });
});

describe("account deletion", () => {
  it("a user with links, joins and friendships they asked for deletes cleanly", async () => {
    const challenger = await user("Del Challenger");
    const joiner = await user("Del Joiner");
    const token = await mintToken(await game("Del Game"), challenger);
    await join(token, joiner);
    const otherToken = await mintToken(await game("Del Game 2"), joiner);
    await join(otherToken, challenger);

    await deleteUserAccount(joiner);

    expect(await rows("SELECT 1 FROM users WHERE id = $1", [joiner])).toEqual([]);
    expect(await rows("SELECT 1 FROM challenge_links WHERE challenger_id = $1", [joiner])).toEqual(
      [],
    );
    expect(await rows("SELECT 1 FROM challenge_link_joins WHERE user_id = $1", [joiner])).toEqual(
      [],
    );
    // The challenger's link survives; the friendship went with the account.
    expect(await rows("SELECT 1 FROM challenge_links WHERE token = $1", [token])).toHaveLength(1);
    expect(await edge(challenger, joiner)).toBeNull();
  });

  it("a friendship someone else asked for keeps its row with requested_by set null", async () => {
    const a = await user("Keep A");
    const b = await user("Keep B");
    const gone = await user("Gone Requester");
    const [low, high] = a < b ? [a, b] : [b, a];
    await rows(
      "INSERT INTO friendships (user_low, user_high, requested_by, source) VALUES ($1, $2, $3, 'request')",
      [low, high, gone],
    );
    await deleteUserAccount(gone);
    expect(await edge(a, b)).toEqual({ requested_by: null, source: "request" });
  });
});

describe("pre-ship fixes", () => {
  const shift = (days: number) => todayPeriodKey(new Date(Date.now() + days * 86_400_000));

  it("C1: an expired or bad bearer on the resolve is a 401 (the client refreshes); no bearer is public", async () => {
    const challenger = await user("Exp Challenger");
    const viewer = await user("Exp Viewer");
    const token = await mintToken(await game("Expiry Game"), challenger);
    // A managed access token lasts an hour; sign one two hours in the past.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() - 2 * 3_600_000));
    const expired = signSession(viewer, { sessionId: "00000000-0000-4000-8000-0000000000ee" });
    vi.useRealTimers();
    const asBearer = async (bearer: string) => {
      const res = await buildApp().request(`/v1/challenge-links/${token}`, {
        headers: { Authorization: `Bearer ${bearer}`, "X-Workshop-Client": "highscore" },
      });
      return res.status;
    };
    expect(await asBearer(expired)).toBe(401);
    expect(await asBearer("garbage.token")).toBe(401);
    expect((await resolve(token)).status).toBe(200);
    expect((await resolve(token, viewer)).body.viewer).toBeDefined();
    // The other optional-auth reads behave the same.
    const share = await buildApp().request("/v1/friends/requests/abcdefgh12", {
      headers: { Authorization: `Bearer ${expired}` },
    });
    expect(share.status).toBe(401);
  });

  it("B3: with ?today the link's day is current only on that day; bad or far dates fall back", async () => {
    const challenger = await user("Day Challenger");
    const g = await game("Day Game");
    const token = await mintToken(g, challenger);
    await rows(
      `INSERT INTO game_scores (game_id, user_id, period_key, score_raw, score_value)
       VALUES ($1, $2, $3, '5', 5)`,
      [g, challenger, todayPeriodKey()],
    );
    const withToday = (today: string) => call("GET", `/v1/challenge-links/${token}?today=${today}`);
    expect((await withToday(todayPeriodKey())).body).toMatchObject({
      current: true,
      score: { value: 5 },
    });
    // The viewer is already on the next day: yesterday's score is not "to beat".
    expect((await withToday(shift(1))).body).toMatchObject({ current: false, score: null });
    // The viewer is still on the day before (the challenger is past midnight).
    expect((await withToday(shift(-1))).body).toMatchObject({ current: false, score: null });
    // Invalid or out-of-window dates are ignored: the server rule decides.
    for (const bad of ["2026-02-31", "0000-00-00", shift(5), "x"]) {
      const res = await withToday(bad);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ current: true });
    }
  });

  it("B1: cardVersion changes when the card's content changes, and the mint names the image URL", async () => {
    const challenger = await user("Card Challenger");
    const g = await game("Card Game");
    flags.public = true;
    const minted = await mint(g, challenger);
    flags.public = false;
    const token = minted.body.token as string;
    const v1 = (await resolve(token)).body.cardVersion as string;
    expect(v1).toMatch(/^[a-z0-9]+$/);
    expect(minted.body.cardImageUrl).toBe(`http://localhost:8082/og/c/${token}.png?v=${v1}`);
    expect((await resolve(token)).body.cardVersion).toBe(v1);
    await rows(
      `INSERT INTO game_scores (game_id, user_id, period_key, score_raw, score_value)
       VALUES ($1, $2, $3, '7', 7)`,
      [g, challenger, todayPeriodKey()],
    );
    const v2 = (await resolve(token)).body.cardVersion as string;
    expect(v2).not.toBe(v1);
    await rows("UPDATE challenge_links SET period_key = '2020-01-01' WHERE token = $1", [token]);
    const v3 = (await resolve(token)).body.cardVersion as string;
    expect(v3).not.toBe(v2);
    // The viewer's own date never changes the card (the crawler has none).
    await rows("UPDATE challenge_links SET period_key = $2 WHERE token = $1", [
      token,
      todayPeriodKey(),
    ]);
    expect(
      (await call("GET", `/v1/challenge-links/${token}?today=${shift(1)}`)).body.cardVersion,
    ).toBe(v2);
  });

  it("B2: removed after an instant join through one link, another link of the same challenger only sends a request", async () => {
    const challenger = await user("Two Links");
    const joiner = await user("Link Hopper");
    const first = await mintToken(await game("First Link Game"), challenger);
    const second = await mintToken(await game("Second Link Game"), challenger);
    expect((await join(first, joiner)).body.status).toBe("accepted");
    const [low, high] = challenger < joiner ? [challenger, joiner] : [joiner, challenger];
    await rows("DELETE FROM friendships WHERE user_low = $1 AND user_high = $2", [low, high]);
    // The landing already says so: Add is a request for them, not for others.
    expect((await resolve(second, joiner)).body.instant).toBe(false);
    expect((await resolve(second)).body.instant).toBe(true);
    const res = await join(second, joiner);
    expect(res.body).toMatchObject({ status: "pending", instant: false });
    expect(await edge(challenger, joiner)).toBeNull();
    // Someone else still joins the second link at once.
    expect((await join(second, await user("Fresh Joiner"))).body.status).toBe("accepted");
  });

  describe("the preview picture (GET /:token/card)", () => {
    /** A real one-colour PNG. */
    function png(size: number, rgb: [number, number, number]): Buffer {
      const chunk = (type: string, data: Buffer) => {
        const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
        const out = Buffer.alloc(body.length + 8);
        out.writeUInt32BE(data.length, 0);
        body.copy(out, 4);
        out.writeUInt32BE(crc32(body), body.length + 4);
        return out;
      };
      const raw = Buffer.alloc(size * (1 + size * 3));
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) raw.set(rgb, y * (1 + size * 3) + 1 + x * 3);
      }
      const header = Buffer.alloc(13);
      header.writeUInt32BE(size, 0);
      header.writeUInt32BE(size, 4);
      header.set([8, 2, 0, 0, 0], 8);
      return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", header),
        chunk("IDAT", deflateSync(raw)),
        chunk("IEND", Buffer.alloc(0)),
      ]);
    }

    async function card(token: string, version?: string) {
      const res = await buildApp().request(
        `/v1/challenge-links/${token}/card${version ? `?v=${version}` : ""}`,
      );
      return {
        status: res.status,
        type: res.headers.get("Content-Type"),
        cache: res.headers.get("Cache-Control") ?? "",
        body: Buffer.from(await res.arrayBuffer()),
      };
    }

    const storedCards = () =>
      existsSync(joinPath(process.env.IMAGE_STORAGE_DIR ?? "", "challenge-cards"))
        ? readdirSync(joinPath(process.env.IMAGE_STORAGE_DIR ?? "", "challenge-cards"))
        : [];

    it("draws a 1200x630 PNG once, stores it, and keeps only a current version for a day", async () => {
      const challenger = await user("Card Carla");
      const gameId = await game("Card Game");
      icons.byGame.set(gameId, { contentType: "image/png", body: png(64, [255, 90, 50]) });
      const avatarKey = `avatars/${challenger}/0123456789abcdef.png`;
      await putImageObject(avatarKey, png(48, [40, 120, 200]), "image/png");
      await rows("UPDATE users SET avatar_key = $1 WHERE id = $2", [avatarKey, challenger]);
      const token = await mintToken(gameId, challenger);
      const version = (await call("GET", `/v1/challenge-links/${token}`)).body
        .cardVersion as string;

      const before = storedCards().length;
      const first = await card(token, version);
      expect(first.status).toBe(200);
      expect(first.type).toBe("image/png");
      expect(readImageDimensions(first.body)).toEqual({ width: 1200, height: 630 });
      expect(first.cache).toContain("max-age=86400");
      expect(storedCards()).toHaveLength(before + 1);

      // The same person and game on another day is another link, the same picture.
      const again = await card(token, version);
      expect(again.body.equals(first.body)).toBe(true);
      expect(storedCards()).toHaveLength(before + 1);

      // An old or missing version must not be kept for a day under that address.
      expect((await card(token, "stale")).cache).toBe("public, max-age=300, s-maxage=300");
      expect((await card(token)).cache).toBe("public, max-age=300, s-maxage=300");

      // A new photo is a new picture.
      const nextKey = `avatars/${challenger}/fedcba9876543210.png`;
      await putImageObject(nextKey, png(48, [200, 40, 40]), "image/png");
      await rows("UPDATE users SET avatar_key = $1 WHERE id = $2", [nextKey, challenger]);
      const changed = await card(token);
      expect(changed.body.equals(first.body)).toBe(false);
      expect(storedCards()).toHaveLength(before + 2);
    });

    it("no photo draws the initial and is a finished card; a picture that failed to load is not kept", async () => {
      const challenger = await user("Noah Nophoto");
      const gameId = await game("Iconless Game");
      const token = await mintToken(gameId, challenger);
      const version = (await call("GET", `/v1/challenge-links/${token}`)).body
        .cardVersion as string;

      // The icon cache has nothing for this game: drawn with HighScore's own
      // mark, served, held briefly, and not stored.
      const before = storedCards().length;
      const withoutIcon = await card(token, version);
      expect(withoutIcon.status).toBe(200);
      expect(readImageDimensions(withoutIcon.body)).toEqual({ width: 1200, height: 630 });
      expect(withoutIcon.cache).toBe("public, max-age=300, s-maxage=300");
      expect(storedCards()).toHaveLength(before);

      icons.byGame.set(gameId, { contentType: "image/png", body: png(64, [20, 200, 120]) });
      const withIcon = await card(token, version);
      expect(withIcon.cache).toContain("max-age=86400");
      expect(withIcon.body.equals(withoutIcon.body)).toBe(false);
      expect(storedCards()).toHaveLength(before + 1);

      // A photo whose file is gone: their initial, but not the card to keep.
      await rows("UPDATE users SET avatar_key = $1 WHERE id = $2", [
        `avatars/${challenger}/00000000000000aa.png`,
        challenger,
      ]);
      const missingPhoto = await card(
        token,
        (await call("GET", `/v1/challenge-links/${token}`)).body.cardVersion as string,
      );
      expect(missingPhoto.status).toBe(200);
      expect(missingPhoto.cache).toBe("public, max-age=300, s-maxage=300");
      expect(storedCards()).toHaveLength(before + 1);
    });

    it("an unknown link has no picture", async () => {
      expect((await card("nope1234")).status).toBe(404);
    });
  });
});
