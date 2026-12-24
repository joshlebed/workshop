// Pokes and challenges on PGlite with the real migrations: the nudge rules
// (kind chosen by the server, challenges, recipients with no device or pushes
// off, the 15-a-day allowance), the board and home state, challenge
// candidates, the inbox, the game read and the poke-push pref. The shared
// basics (periods, blocks, repeats, admins) are in `nudges.test.ts`.

import { PGlite } from "@electric-sql/pglite";
import { POKES_V2_DAILY_LIMIT } from "@workshop/shared/constants";
import { shiftPeriodKey } from "@workshop/shared/games";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { signSession } from "../../lib/session.js";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../../db/client.js", () => ({
  getDb: () => testDb,
}));

// The launch time the inbox badge counts from for an account that never opened
// its inbox: long before any row here, so the whole window counts, unless a
// test sets it.
const LONG_AGO = "2000-01-01T00:00:00Z";
const launch = vi.hoisted(() => ({ at: "2000-01-01T00:00:00Z" }));
vi.mock("@workshop/shared/constants", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@workshop/shared/constants")>();
  return {
    ...actual,
    get POKES_V2_LAUNCHED_AT() {
      return launch.at;
    },
  };
});

const { sendExpoPushMessages } = vi.hoisted(() => ({
  sendExpoPushMessages: vi.fn(async (messages: { to: string }[]) => ({
    sent: messages.length,
    failed: 0,
    prunedTokens: [] as string[],
    outcomes: messages.map((m) => ({ to: m.to, status: "ok" as const })),
  })),
}));
vi.mock("../../lib/expoPush.js", () => ({ sendExpoPushMessages }));

const { refreshReminderSlotsQuietly } = vi.hoisted(() => ({
  refreshReminderSlotsQuietly: vi.fn(async () => {}),
}));
vi.mock("../../lib/reminderSlots.js", () => ({ refreshReminderSlotsQuietly }));

import { gameRoutes } from "./games.js";
import { inboxRoutes } from "./inbox.js";
import { meRoutes } from "./me.js";

let n = 0;
const nextId = () => `00000000-0000-4000-8000-0000000002${String(n++).padStart(2, "0")}`;
const TODAY = new Date().toISOString().slice(0, 10);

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

async function makeUser(
  name: string,
  opts: { device?: boolean; pokesEnabled?: boolean } = {},
): Promise<string> {
  const id = nextId();
  await rows(`INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)`, [
    id,
    `${name.toLowerCase()}@example.test`,
    name,
  ]);
  if (opts.device !== false) {
    await rows(
      `INSERT INTO push_tokens (user_id, expo_push_token, platform, timezone)
       VALUES ($1, $2, 'ios', 'UTC')`,
      [id, `ExponentPushToken[${id.slice(-4)}]`],
    );
  }
  if (opts.pokesEnabled === false) {
    await rows(`INSERT INTO notification_prefs (user_id, pokes_enabled) VALUES ($1, false)`, [id]);
  }
  return id;
}

async function befriend(a: string, b: string, extra: { requestedBy?: string; at?: string } = {}) {
  const [low, high] = a < b ? [a, b] : [b, a];
  await rows(
    `INSERT INTO friendships (user_low, user_high, requested_by, source, created_at)
     VALUES ($1, $2, $3, $4, coalesce($5::timestamptz, now()))`,
    [low, high, extra.requestedBy ?? null, extra.requestedBy ? "request" : null, extra.at ?? null],
  );
}

async function createGame(title: string, unit: string | null = null): Promise<string> {
  const [row] = await rows<{ id: string }>(
    `INSERT INTO games (title, url, normalized_url, score_unit)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [title, `https://${title.toLowerCase()}.example`, `${title.toLowerCase()}.example`, unit],
  );
  return row?.id ?? "";
}

async function own(userId: string, gameId: string) {
  await rows(`INSERT INTO user_games (user_id, game_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
    userId,
    gameId,
  ]);
}

async function score(userId: string, gameId: string, periodKey = TODAY, value: number | null = 3) {
  await rows(
    `INSERT INTO game_scores (game_id, user_id, period_key, score_raw, score_value)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (game_id, user_id, period_key) DO UPDATE SET score_value = EXCLUDED.score_value`,
    [gameId, userId, periodKey, `Score ${value ?? "?"}`, value],
  );
}

function nudge(asUser: string, userId: string, gameId: string, periodKey = TODAY) {
  return gameRoutes.request(`/${gameId}/nudges`, {
    method: "POST",
    headers: authHeaders(asUser),
    body: JSON.stringify({ userId, periodKey }),
  });
}

async function json<T>(res: Response | Promise<Response>, status = 200): Promise<T> {
  const r = await res;
  expect(r.status).toBe(status);
  return (await r.json()) as T;
}

async function reason(res: Response): Promise<string | undefined> {
  return ((await res.json()) as { details?: { reason?: string } }).details?.reason;
}

interface SendBody {
  kind: string;
  nudges: { remaining: number | null; limit: number | null; nudgedUserIds: string[] };
}

type PushCall = {
  recipientId: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
}[];

function lastPush(): PushCall | undefined {
  return sendExpoPushMessages.mock.calls.at(-1)?.[0] as PushCall | undefined;
}

// Cast: Alice sends. Bob played; Carol has the game, not played; Dave has no
// game and no device; Erin turned poke pushes off; Ivy played with no device;
// Gus is blocked; Leo played; Hank has no device.
let alice: string;
let bob: string;
let carol: string;
let dave: string;
let erin: string;
let ivy: string;
let gus: string;
let leo: string;
let hank: string;
let gameA: string;
let timeGame: string;

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);
  process.env.LOG_LEVEL = "error";

  const pglite = new PGlite();
  testDb = drizzle(pglite);
  await migrate(testDb, { migrationsFolder: "./drizzle" });

  alice = await makeUser("Alice");
  bob = await makeUser("Bob");
  carol = await makeUser("Carol");
  dave = await makeUser("Dave", { device: false });
  erin = await makeUser("Erin", { pokesEnabled: false });
  ivy = await makeUser("Ivy", { device: false });
  gus = await makeUser("Gus");
  leo = await makeUser("Leo");
  hank = await makeUser("Hank", { device: false });
  for (const f of [bob, carol, dave, erin, ivy, gus, leo, hank]) await befriend(alice, f);
  await rows(`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [gus, alice]);

  gameA = await createGame("Alpha");
  timeGame = await createGame("Clocky", "seconds");
  for (const u of [alice, bob, carol, erin, ivy, gus, leo, hank]) await own(u, gameA);
  for (const u of [alice, bob, ivy, gus, leo]) await score(u, gameA);
  await own(alice, timeGame);
  await score(alice, timeGame, TODAY, 125);
}, 60_000);

describe("sending", () => {
  it("pokes a friend who played, with the poke copy and data", async () => {
    sendExpoPushMessages.mockClear();
    const body = await json<SendBody>(nudge(alice, bob, gameA), 201);
    expect(body).toMatchObject({ kind: "poke" });
    expect(body).not.toHaveProperty("pushed");
    expect(body.nudges.limit).toBe(POKES_V2_DAILY_LIMIT);
    expect(lastPush()).toEqual([
      expect.objectContaining({
        recipientId: bob,
        title: "Alice poked you in Alpha",
        body: "See today's board",
        data: {
          kind: "nudge",
          userId: alice,
          gameId: gameA,
          periodKey: TODAY,
          url: `highscore:///games/${gameA}?date=${TODAY}`,
        },
      }),
    ]);
    expect(
      await rows(
        `SELECT kind, pushed FROM game_nudges WHERE sender_id = $1 AND recipient_id = $2`,
        [alice, bob],
      ),
    ).toEqual([{ kind: "poke", pushed: true }]);
  });

  it("challenges a friend who has not played, quoting the sender's score", async () => {
    sendExpoPushMessages.mockClear();
    const body = await json<SendBody>(nudge(alice, carol, gameA), 201);
    expect(body).toMatchObject({ kind: "challenge" });
    expect(body).not.toHaveProperty("pushed");
    expect(lastPush()?.[0]).toMatchObject({
      title: "Alice challenged you to Alpha",
      body: "Alice got 3. Can you beat it?",
      data: { kind: "challenge", userId: alice, gameId: gameA, periodKey: TODAY },
    });
  });

  it("formats a time score, and invites without one when the score is unreadable", async () => {
    await own(carol, timeGame);
    sendExpoPushMessages.mockClear();
    await json<SendBody>(nudge(alice, carol, timeGame), 201);
    expect(lastPush()?.[0]?.body).toBe("Alice got 2:05. Can you beat it?");

    await score(alice, timeGame, TODAY, null);
    sendExpoPushMessages.mockClear();
    await json<SendBody>(nudge(alice, erin, timeGame), 201);
    // Erin has pokes off, so nothing went out; Leo gets the no-score line.
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
    await json<SendBody>(nudge(alice, leo, timeGame), 201);
    expect(lastPush()?.[0]?.body).toBe("Play it today and compare scores");
    await score(alice, timeGame, TODAY, 125);
  });

  it("challenges a friend without the game or a device, inbox only", async () => {
    sendExpoPushMessages.mockClear();
    const body = await json<SendBody>(nudge(alice, dave, gameA), 201);
    expect(body).toMatchObject({ kind: "challenge" });
    expect(body).not.toHaveProperty("pushed");
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
    expect(
      await rows(
        `SELECT kind, pushed FROM game_nudges WHERE sender_id = $1 AND recipient_id = $2`,
        [alice, dave],
      ),
    ).toEqual([{ kind: "challenge", pushed: false }]);
  });

  it("tells the sender nothing about whether the friend has notifications", async () => {
    const sol = await makeUser("Sol");
    const tia = await makeUser("Tia");
    const una = await makeUser("Una", { device: false });
    const vix = await makeUser("Vix", { pokesEnabled: false });
    for (const f of [tia, una, vix]) await befriend(sol, f);
    const g = await createGame("Quiet");
    await score(sol, g);
    const menu = await json<{ withoutGame: Record<string, unknown>[] }>(
      gameRoutes.request(`/${g}/challenge-candidates?periodKey=${TODAY}`, {
        headers: authHeaders(sol),
      }),
    );
    // Same fields for each friend; nothing about a device or the setting.
    expect(new Set(menu.withoutGame.map((c) => Object.keys(c).sort().join()))).toEqual(
      new Set(["avatarVersion,challenged,displayName,id"]),
    );
    const sends = [];
    for (const f of [tia, una, vix]) sends.push(await json<SendBody>(nudge(sol, f, g), 201));
    for (const body of sends) {
      expect(Object.keys(body).sort()).toEqual(["kind", "nudges"]);
      expect(body.kind).toBe("challenge");
    }
    // Only Tia's push went out; the rows say so for the operator alone.
    expect(
      await rows(`SELECT recipient_id, pushed FROM game_nudges WHERE sender_id = $1`, [sol]),
    ).toEqual(
      expect.arrayContaining([
        { recipient_id: tia, pushed: true },
        { recipient_id: una, pushed: false },
        { recipient_id: vix, pushed: false },
      ]),
    );
  });

  it("records but does not push when the friend turned poke pushes off", async () => {
    sendExpoPushMessages.mockClear();
    const body = await json<SendBody>(nudge(alice, erin, gameA), 201);
    expect(body).toMatchObject({ kind: "challenge" });
    expect(body).not.toHaveProperty("pushed");
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
  });

  it("keeps the row and the spend when Expo refuses", async () => {
    sendExpoPushMessages.mockResolvedValueOnce({
      sent: 0,
      failed: 1,
      prunedTokens: [],
      outcomes: [],
    });
    const before = (
      await json<{ nudges: { remaining: number } }>(
        gameRoutes.request(`/${gameA}/leaderboard?period=${TODAY}`, {
          headers: authHeaders(alice),
        }),
      )
    ).nudges.remaining;
    const body = await json<SendBody>(nudge(alice, leo, gameA), 201);
    expect(body).toMatchObject({ kind: "poke" });
    expect(body).not.toHaveProperty("pushed");
    expect(body.nudges.remaining).toBe(before - 1);
    expect(
      await rows(
        `SELECT pushed FROM game_nudges WHERE sender_id = $1 AND recipient_id = $2 AND game_id = $3`,
        [alice, leo, gameA],
      ),
    ).toEqual([{ pushed: false }]);
  });

  it("challenges before the sender has posted, with the no-score copy", async () => {
    const uma = await makeUser("Uma");
    const wes = await makeUser("Wes");
    await befriend(uma, wes);
    const fresh = await createGame("Fresh");
    await own(wes, fresh);
    sendExpoPushMessages.mockClear();
    const body = await json<SendBody>(nudge(uma, wes, fresh), 201);
    expect(body).toMatchObject({ kind: "challenge" });
    expect(body).not.toHaveProperty("pushed");
    expect(lastPush()?.[0]).toMatchObject({
      recipientId: wes,
      title: "Uma challenged you to Fresh",
      body: "Play it today and compare scores",
      data: { kind: "challenge", userId: uma, gameId: fresh, periodKey: TODAY },
    });
    const [row] = await rows<{ kind: string }>(
      `SELECT kind FROM game_nudges WHERE sender_id = $1 AND recipient_id = $2`,
      [uma, wes],
    );
    expect(row?.kind).toBe("challenge");

    // The menu works before posting too: candidates and a usable allowance.
    const menu = await json<{
      withGame: { id: string; challenged: boolean }[];
      allowance: { remaining: number; canSend: boolean };
    }>(
      gameRoutes.request(`/${fresh}/challenge-candidates?periodKey=${TODAY}`, {
        headers: authHeaders(uma),
      }),
    );
    expect(menu.withGame).toEqual([expect.objectContaining({ id: wes, challenged: true })]);
    expect(menu.allowance).toMatchObject({
      remaining: POKES_V2_DAILY_LIMIT - 1,
      canSend: true,
    });
  });

  it("keeps a poke behind the sender's own score", async () => {
    const uli = await makeUser("Uli");
    const pol = await makeUser("Quill");
    await befriend(uli, pol);
    const g = await createGame("Gated");
    for (const u of [uli, pol]) await own(u, g);
    await score(pol, g);
    // Quill posted, so it would be a poke: Uli needs a score first.
    const poke = await nudge(uli, pol, g);
    expect(poke.status).toBe(409);
    expect(await reason(poke)).toBe("not_played");
    expect(await rows(`SELECT 1 FROM game_nudges WHERE sender_id = $1`, [uli])).toEqual([]);
  });

  it("still refuses: unposted poke, repeats, blocks, strangers", async () => {
    const other = await createGame("Other");
    await score(bob, other);
    const notPlayed = await nudge(alice, bob, other);
    expect(notPlayed.status).toBe(409);
    expect(await reason(notPlayed)).toBe("not_played");

    const again = await nudge(alice, bob, gameA);
    expect(again.status).toBe(409);
    expect(await reason(again)).toBe("already_nudged");

    // Hank (no device) posts: he is on Alice's board from here on.
    await score(hank, gameA);

    expect((await nudge(alice, gus, gameA)).status).toBe(404);
    const stranger = await makeUser("Stranger");
    expect((await nudge(alice, stranger, gameA)).status).toBe(404);
  });
});

// Sending never depends on the sender's notifications (the
// `sender_unreachable` refusal is gone): no device, no permission, a pruned
// token and web all send. Only the recipient's device and setting decide
// whether a push goes out, and every other rule still applies.
describe("a sender without a device", () => {
  const devicesOf = (userId: string) =>
    rows(`SELECT 1 FROM push_tokens WHERE user_id = $1`, [userId]);
  const prefsOf = (userId: string) =>
    rows(`SELECT 1 FROM notification_prefs WHERE user_id = $1`, [userId]);

  let holly: string;
  let wren: string;
  let solo: string;

  it("pokes on the first try: the friend's device gets the push, the inbox gets the row", async () => {
    holly = await makeUser("Holly", { device: false });
    wren = await makeUser("Wren");
    await befriend(holly, wren);
    solo = await createGame("Solo");
    for (const u of [holly, wren]) await score(u, solo);
    expect(await devicesOf(holly)).toEqual([]);
    sendExpoPushMessages.mockClear();
    const body = await json<SendBody>(nudge(holly, wren, solo), 201);
    expect(body).toMatchObject({
      kind: "poke",
      nudges: { remaining: POKES_V2_DAILY_LIMIT - 1, nudgedUserIds: [wren] },
    });
    expect(Object.keys(body).sort()).toEqual(["kind", "nudges"]);
    expect(sendExpoPushMessages).toHaveBeenCalledTimes(1);
    expect(lastPush()).toEqual([
      expect.objectContaining({
        recipientId: wren,
        to: `ExponentPushToken[${wren.slice(-4)}]`,
        title: "Holly poked you in Solo",
        data: expect.objectContaining({ kind: "nudge", userId: holly, gameId: solo }),
      }),
    ]);
    expect(
      await rows(
        `SELECT kind, pushed FROM game_nudges WHERE sender_id = $1 AND recipient_id = $2`,
        [holly, wren],
      ),
    ).toEqual([{ kind: "poke", pushed: true }]);
    const inbox = await json<{ items: { kind: string; user: { id: string } }[] }>(
      inboxRoutes.request("/", { headers: authHeaders(wren) }),
    );
    expect(inbox.items).toEqual([
      expect.objectContaining({ kind: "poke", user: expect.objectContaining({ id: holly }) }),
    ]);
    // Nothing was turned on for the sender along the way.
    expect(await devicesOf(holly)).toEqual([]);
    expect(await prefsOf(holly)).toEqual([]);
  });

  it("is told it may send on every read an installed app gates on", async () => {
    // Apps on JS from before this change hold the send when `canSend` is false.
    const board = await json<{ nudges: { canSend: boolean; remaining: number } }>(
      gameRoutes.request(`/${solo}/leaderboard?period=${TODAY}`, { headers: authHeaders(holly) }),
    );
    expect(board.nudges).toMatchObject({ canSend: true, remaining: POKES_V2_DAILY_LIMIT - 1 });
    const home = await json<{ nudges?: { canSend: boolean } }>(
      gameRoutes.request(`/?period=${TODAY}`, { headers: authHeaders(holly) }),
    );
    expect(home.nudges?.canSend).toBe(true);
    const menu = await json<{ allowance: { canSend: boolean } }>(
      gameRoutes.request(`/${solo}/challenge-candidates?periodKey=${TODAY}`, {
        headers: authHeaders(holly),
      }),
    );
    expect(menu.allowance.canSend).toBe(true);
  });

  it("reaches only what the recipient allows: pokes off or no device is inbox only", async () => {
    const nia = await makeUser("Nadia", { device: false });
    const quiet = await makeUser("Hushed", { pokesEnabled: false });
    const bare = await makeUser("Bartok", { device: false });
    const loud = await makeUser("Louie");
    for (const f of [quiet, bare, loud]) await befriend(nia, f);
    const g = await createGame("Reach");
    sendExpoPushMessages.mockClear();
    for (const f of [quiet, bare, loud]) {
      expect(await json<SendBody>(nudge(nia, f, g), 201)).toMatchObject({ kind: "challenge" });
    }
    // One push, to the one friend with a device and pokes on.
    expect(sendExpoPushMessages).toHaveBeenCalledTimes(1);
    expect(lastPush()?.[0]).toMatchObject({
      recipientId: loud,
      title: "Nadia challenged you to Reach",
    });
    expect(
      await rows(`SELECT recipient_id, pushed FROM game_nudges WHERE sender_id = $1`, [nia]),
    ).toEqual(
      expect.arrayContaining([
        { recipient_id: quiet, pushed: false },
        { recipient_id: bare, pushed: false },
        { recipient_id: loud, pushed: true },
      ]),
    );
    // Each of them has the inbox entry, push or not.
    for (const f of [quiet, bare, loud]) {
      const inbox = await json<{ items: { kind: string; user: { id: string } }[] }>(
        inboxRoutes.request("/", { headers: authHeaders(f) }),
      );
      expect(inbox.items).toEqual([
        expect.objectContaining({ kind: "challenge", user: expect.objectContaining({ id: nia }) }),
      ]);
    }
    // The recipients' settings are untouched; the sender still has none.
    expect(
      await rows(`SELECT pokes_enabled FROM notification_prefs WHERE user_id = $1`, [quiet]),
    ).toEqual([{ pokes_enabled: false }]);
    expect(await prefsOf(bare)).toEqual([]);
    expect(await prefsOf(nia)).toEqual([]);
    expect(await devicesOf(nia)).toEqual([]);
  });

  it("keeps every other rule: own score for a poke, once a day, blocks, strangers, the day", async () => {
    const ned = await makeUser("Nedra", { device: false });
    const pat = await makeUser("Patsy");
    const blocker = await makeUser("Blockade");
    const stranger = await makeUser("Outlander");
    for (const f of [pat, blocker]) await befriend(ned, f);
    await rows(`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [blocker, ned]);
    const g = await createGame("Rules");
    await score(pat, g);

    const unposted = await nudge(ned, pat, g);
    expect(unposted.status).toBe(409);
    expect(await reason(unposted)).toBe("not_played");

    await score(ned, g);
    expect((await nudge(ned, pat, g)).status).toBe(201);
    const again = await nudge(ned, pat, g);
    expect(again.status).toBe(409);
    expect(await reason(again)).toBe("already_nudged");

    expect((await nudge(ned, blocker, g)).status).toBe(404);
    expect((await nudge(ned, stranger, g)).status).toBe(404);
    expect((await nudge(ned, ned, g)).status).toBe(400);
    expect((await nudge(ned, pat, g, "2020-01-01")).status).toBe(400);
    expect(await rows(`SELECT recipient_id FROM game_nudges WHERE sender_id = $1`, [ned])).toEqual([
      { recipient_id: pat },
    ]);
  });

  it(`stops at ${POKES_V2_DAILY_LIMIT} a day like anyone else`, async () => {
    const max = await makeUser("Maxine", { device: false });
    const g = await createGame("Capped");
    const friends: string[] = [];
    for (let i = 0; i <= POKES_V2_DAILY_LIMIT; i += 1) {
      const friend = await makeUser(`Capfriend${i}`, { device: false });
      await befriend(max, friend);
      friends.push(friend);
    }
    for (const friend of friends.slice(0, POKES_V2_DAILY_LIMIT)) {
      expect((await nudge(max, friend, g)).status).toBe(201);
    }
    const over = await nudge(max, friends[POKES_V2_DAILY_LIMIT] as string, g);
    expect(over.status).toBe(429);
    expect(await reason(over)).toBe("daily_limit");
    expect(await rows(`SELECT 1 FROM game_nudges WHERE sender_id = $1`, [max])).toHaveLength(
      POKES_V2_DAILY_LIMIT,
    );
  });
});

describe("allowance", () => {
  it(`stops at ${POKES_V2_DAILY_LIMIT} a day combined, also when two sends race`, async () => {
    const sender = await makeUser("Sam");
    const game = await createGame("Busy");
    await score(sender, game);
    const targets: string[] = [];
    for (let i = 0; i < POKES_V2_DAILY_LIMIT + 2; i++) {
      const t = await makeUser(`Target${i}`);
      await befriend(sender, t);
      if (i % 2 === 0) await score(t, game); // a mix of pokes and challenges
      targets.push(t);
    }
    for (const t of targets.slice(0, POKES_V2_DAILY_LIMIT - 1)) {
      expect((await nudge(sender, t, game)).status).toBe(201);
    }
    // One left; two at once. Never more than the allowance is stored.
    const raced = await Promise.all([
      nudge(sender, targets[POKES_V2_DAILY_LIMIT - 1] as string, game),
      nudge(sender, targets[POKES_V2_DAILY_LIMIT] as string, game),
    ]);
    for (const res of raced) expect([201, 429]).toContain(res.status);
    const stored = await rows(`SELECT kind FROM game_nudges WHERE sender_id = $1`, [sender]);
    expect(stored.length).toBeLessThanOrEqual(POKES_V2_DAILY_LIMIT);
    expect(new Set(stored.map((r) => r.kind))).toEqual(new Set(["poke", "challenge"]));

    // Top it up if the race lost both, then the next one is refused.
    const last = targets[POKES_V2_DAILY_LIMIT + 1] as string;
    if (stored.length < POKES_V2_DAILY_LIMIT) {
      expect((await nudge(sender, last, game)).status).toBe(201);
    } else {
      const over = await nudge(sender, last, game);
      expect(over.status).toBe(429);
      expect(await reason(over)).toBe("daily_limit");
    }
    expect(await rows(`SELECT 1 FROM game_nudges WHERE sender_id = $1`, [sender])).toHaveLength(
      POKES_V2_DAILY_LIMIT,
    );
  });
});

describe("board and home state", () => {
  it("offers every friend on the board, with the daily limit", async () => {
    const board = await json<{
      nudges: {
        limit: number;
        reachableUserIds: string[];
        nudgedUserIds: string[];
        challengedUserIds?: string[];
      };
    }>(
      gameRoutes.request(`/${gameA}/leaderboard?period=${TODAY}`, { headers: authHeaders(alice) }),
    );
    expect(board.nudges.limit).toBe(POKES_V2_DAILY_LIMIT);
    // Ivy has no device and is still reachable. (Gus is listed because this
    // fixture keeps the friendship a real block drops; a send to him 404s.)
    expect([...board.nudges.reachableUserIds].sort()).toEqual([bob, gus, hank, ivy, leo].sort());
    expect(board.nudges.nudgedUserIds).toEqual(expect.arrayContaining([bob, leo]));
    // Bob and Leo were poked (they had posted): no challenge among the lit hands.
    expect(board.nudges.challengedUserIds).toEqual([]);
  });

  it("gives every viewer the same rules once they posted", async () => {
    await score(carol, gameA);
    const board = await json<{ nudges: { limit: number; reachableUserIds: string[] } }>(
      gameRoutes.request(`/${gameA}/leaderboard?period=${TODAY}`, { headers: authHeaders(carol) }),
    );
    expect(board.nudges.limit).toBe(POKES_V2_DAILY_LIMIT);
    expect(board.nudges.reachableUserIds).toEqual([alice]);
  });

  it("gives the home the allowance, who was nudged per game, and the inbox badge", async () => {
    // A friend pokes Alice so her inbox has something in it.
    await score(bob, timeGame);
    await own(bob, timeGame);
    expect((await nudge(bob, alice, gameA)).status).toBe(201);

    const home = await json<{
      nudges?: { limit: number; remaining: number; canSend: boolean };
      inboxUnread?: number;
      games: { gameId: string; nudgedUserIds?: string[]; challengedUserIds?: string[] }[];
    }>(gameRoutes.request(`/?period=${TODAY}`, { headers: authHeaders(alice) }));
    const sentToday = await rows(
      `SELECT 1 FROM game_nudges WHERE sender_id = $1 AND period_key = $2`,
      [alice, TODAY],
    );
    expect(home.nudges).toEqual({
      limit: POKES_V2_DAILY_LIMIT,
      remaining: POKES_V2_DAILY_LIMIT - sentToday.length,
      canSend: true,
    });
    expect(home.inboxUnread).toBe(1);
    const a = home.games.find((g) => g.gameId === gameA);
    expect([...(a?.nudgedUserIds ?? [])].sort()).toEqual([bob, carol, dave, erin, leo].sort());
    // Which of those were challenges, so a lit hand can say "Challenged".
    expect([...(a?.challengedUserIds ?? [])].sort()).toEqual([carol, dave, erin].sort());
    // Carol was challenged, then posted: her hand on the board is lit as a challenge.
    const board = await json<{ nudges: { challengedUserIds?: string[] } }>(
      gameRoutes.request(`/${gameA}/leaderboard?period=${TODAY}`, { headers: authHeaders(alice) }),
    );
    expect(board.nudges.challengedUserIds).toEqual([carol]);
    const t = home.games.find((g) => g.gameId === timeGame);
    expect([...(t?.nudgedUserIds ?? [])].sort()).toEqual([carol, erin, leo].sort());
  });

  it("gives every home the allowance on a current day, and nothing on a past day", async () => {
    const bobHome = await json<Record<string, unknown>>(
      gameRoutes.request(`/?period=${TODAY}`, { headers: authHeaders(bob) }),
    );
    expect(bobHome.nudges).toMatchObject({ limit: POKES_V2_DAILY_LIMIT });
    expect(typeof bobHome.inboxUnread).toBe("number");
    const bobA = (bobHome.games as { gameId: string; nudgedUserIds?: string[] }[]).find(
      (g) => g.gameId === gameA,
    );
    expect(bobA?.nudgedUserIds).toEqual([alice]);

    const past = await json<Record<string, unknown>>(
      gameRoutes.request(`/?period=2020-01-01`, { headers: authHeaders(alice) }),
    );
    expect(past.nudges).toBeUndefined();
    expect(typeof past.inboxUnread).toBe("number");
  });
});

describe("challenge candidates", () => {
  it("lists friends who have not posted, in two sections, in the menu's order", async () => {
    const vic = await makeUser("Vic");
    const game = await createGame("Cand");
    const elsewhere = await createGame("Elsewhere");
    await own(vic, game);
    await score(vic, game);
    const day = (k: number) => shiftPeriodKey(TODAY, -k);

    const zed = await makeUser("Zed"); // has it, 1 day of it
    const yan = await makeUser("Yan"); // has it, 3 days of it
    const xia = await makeUser("Xia"); // has it, 1 day of it, 4 days of anything
    const bea = await makeUser("Bea"); // lacks it, 2 days of anything
    const abe = await makeUser("abe"); // lacks it, nothing (names sort case-blind)
    const ada = await makeUser("Ada"); // lacks it, nothing
    const done = await makeUser("Done"); // posted it today: on the board instead
    const blocker = await makeUser("Blocker"); // blocked Vic
    const old = await makeUser("Old"); // played 40 days ago only
    for (const f of [zed, yan, xia, bea, abe, ada, done, blocker, old]) await befriend(vic, f);
    await rows(`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [blocker, vic]);
    for (const u of [zed, yan, xia, done, blocker]) await own(u, game);
    await score(zed, game, day(1));
    for (const k of [1, 2, 3]) await score(yan, game, day(k));
    await score(xia, game, day(2));
    for (const k of [1, 2, 3, 4]) await score(xia, elsewhere, day(k));
    for (const k of [1, 5]) await score(bea, elsewhere, day(k));
    await score(old, elsewhere, day(40));
    await score(done, game);

    expect((await nudge(vic, zed, game)).status).toBe(201);
    const res = await json<{
      withGame: { id: string; displayName: string; challenged: boolean; avatarVersion: null }[];
      withoutGame: { id: string }[];
      allowance: { limit: number; remaining: number; canSend: boolean };
    }>(
      gameRoutes.request(`/${game}/challenge-candidates?periodKey=${TODAY}`, {
        headers: authHeaders(vic),
      }),
    );
    expect(res.withGame.map((c) => c.id)).toEqual([yan, xia, zed]);
    expect(res.withGame.map((c) => c.challenged)).toEqual([false, false, true]);
    expect(res.withGame[0]).toEqual({
      id: yan,
      displayName: "Yan",
      avatarVersion: null,
      challenged: false,
    });
    expect(res.withoutGame.map((c) => c.id)).toEqual([bea, abe, ada, old]);
    expect(res.allowance).toEqual({
      limit: POKES_V2_DAILY_LIMIT,
      remaining: POKES_V2_DAILY_LIMIT - 1,
      canSend: true,
    });
  });

  it("404s an unknown game and 400s a bad day", async () => {
    const res = await gameRoutes.request(
      `/00000000-0000-4000-8000-00000000ffff/challenge-candidates`,
      { headers: authHeaders(alice) },
    );
    expect(res.status).toBe(404);
    expect(
      (
        await gameRoutes.request(`/${gameA}/challenge-candidates?periodKey=nope`, {
          headers: authHeaders(alice),
        })
      ).status,
    ).toBe(400);
    // Shaped like a date but not one: 400, never a failed cast (500).
    for (const bad of ["0000-00-00", "2026-02-31", "2026-13-01"]) {
      const res = await gameRoutes.request(`/${gameA}/challenge-candidates?periodKey=${bad}`, {
        headers: authHeaders(alice),
      });
      expect(res.status, bad).toBe(400);
    }
  });
});

interface InboxBody {
  items: {
    id: string;
    kind: string;
    at: string;
    user: { id: string; displayName: string };
    game?: { id: string; title: string };
    periodKey?: string;
  }[];
  unreadCount: number;
  openedAt: string | null;
}

describe("inbox", () => {
  it("notifies each prior commenter once per visible reply on that exact score", async () => {
    const owner = await makeUser("Owner");
    const first = await makeUser("First");
    const second = await makeUser("Second");
    const offline = await makeUser("Offline", { device: false });
    const otherDay = await makeUser("OtherDay");
    const outsider = await makeUser("Outsider");
    const game = await createGame("Puzzle");
    const yesterday = shiftPeriodKey(TODAY, -1);
    for (const user of [first, second, offline, otherDay, outsider]) await befriend(owner, user);
    await befriend(first, second);
    await befriend(first, otherDay);
    await befriend(second, otherDay);
    await befriend(second, offline);
    await score(owner, game);
    await score(owner, game, yesterday);
    const post = (as: string, requestId: string, day = TODAY) =>
      gameRoutes.request(`/${game}/scores/${day}/${owner}/comments`, {
        method: "POST",
        headers: authHeaders(as),
        body: JSON.stringify({ body: "Private spoiler", spoiler: true, requestId }),
      });
    const inbox = (viewer: string) =>
      json<InboxBody>(inboxRoutes.request("/", { headers: authHeaders(viewer) }));
    const badge = async (viewer: string) =>
      (
        await json<{ inboxUnread: number }>(
          gameRoutes.request("/", { headers: authHeaders(viewer) }),
        )
      ).inboxUnread;

    sendExpoPushMessages.mockClear();
    await json(post(otherDay, "yesterday", yesterday), 201);
    await json(post(first, "comment1"), 201);
    await json(post(first, "comment2"), 201);
    await json(post(outsider, "comment3"), 201);
    await json(post(offline, "comment4"), 201);
    expect(sendExpoPushMessages).not.toHaveBeenCalled();
    await json(post(second, "comment5"), 201);
    await json(post(second, "comment5"), 200);
    expect(sendExpoPushMessages).toHaveBeenCalledTimes(1);
    expect(lastPush()).toEqual([
      expect.objectContaining({
        recipientId: first,
        data: expect.objectContaining({
          kind: "score_reply",
          url: `highscore:///games/${game}?date=${TODAY}&replies=${owner}`,
        }),
      }),
    ]);
    expect(JSON.stringify(lastPush())).not.toContain("Private spoiler");
    for (const viewer of [first, offline]) {
      const box = await inbox(viewer);
      expect(box.items).toMatchObject([
        {
          kind: "score_reply",
          user: { id: second },
          game: { id: game },
          periodKey: TODAY,
          ownerId: owner,
        },
      ]);
      expect(JSON.stringify(box)).not.toContain("Private spoiler");
      expect(box.unreadCount).toBe(1);
      expect(await badge(viewer)).toBe(1);
    }
    for (const viewer of [owner, second, otherDay, outsider]) {
      expect((await inbox(viewer)).items).toEqual([]);
    }

    await json(post(owner, "comment6"), 201);
    expect(
      lastPush()
        ?.map((m) => m.recipientId)
        .sort(),
    ).toEqual([first, second, outsider].sort());
    await rows("INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)", [first, second]);
    expect(await badge(first)).toBe(1);
    await json(post(second, "comment7"), 201);
    expect(lastPush()?.map((m) => m.recipientId)).toEqual([owner]);
    expect((await inbox(first)).items.map((i) => i.user.id)).toEqual([owner]);
    sendExpoPushMessages.mockRejectedValueOnce(new Error("offline"));
    await json(post(owner, "comment8"), 201);
    expect(await badge(first)).toBe(2);
  });

  it("shows a challenge with no scores, before and after the viewer posts", async () => {
    const box = await json<InboxBody>(inboxRoutes.request("/", { headers: authHeaders(dave) }));
    expect(box.items).toEqual([
      {
        id: expect.any(String),
        at: expect.any(String),
        kind: "challenge",
        user: { id: alice, displayName: "Alice", avatarVersion: null },
        game: { id: gameA, title: "Alpha", iconUrl: null },
        periodKey: TODAY,
      },
    ]);
    expect(box.unreadCount).toBe(1);
    expect(box.openedAt).toBeNull();

    await score(dave, gameA, TODAY, 5);
    const after = await json<InboxBody>(inboxRoutes.request("/", { headers: authHeaders(dave) }));
    expect(after.items).toEqual(box.items);
  });

  it("lists pokes and challenges newest first", async () => {
    const box = await json<InboxBody>(inboxRoutes.request("/", { headers: authHeaders(carol) }));
    expect(box.items.map((i) => [i.kind, i.game?.title])).toEqual([
      ["challenge", "Clocky"],
      ["challenge", "Alpha"],
    ]);
  });

  it("adds accepted requests and link joins, and drops ex-friends and blocks", async () => {
    const kim = await makeUser("Kim");
    const lee = await makeUser("Lee");
    const moe = await makeUser("Moe");
    const ned = await makeUser("Ned");
    // Carol asked Kim; Kim accepted. Ned asked Carol: not Carol's news.
    await befriend(carol, kim, { requestedBy: carol });
    await befriend(carol, ned, { requestedBy: ned });
    // An old acceptance falls outside the window.
    const oldFriend = await makeUser("Olden");
    await befriend(carol, oldFriend, { requestedBy: carol, at: "2020-01-01T00:00:00Z" });
    // Lee joined through Carol's link and is a friend; Moe joined then unfriended.
    const [link] = await rows<{ id: string }>(
      `INSERT INTO challenge_links (token, challenger_id, game_id, period_key)
       VALUES ('tok-inbox', $1, $2, $3) RETURNING id`,
      [carol, gameA, TODAY],
    );
    await befriend(carol, lee);
    for (const u of [lee, moe]) {
      await rows(
        `INSERT INTO challenge_link_joins (link_id, user_id, friendship_created) VALUES ($1, $2, true)`,
        [link?.id, u],
      );
    }

    const box = await json<InboxBody>(inboxRoutes.request("/", { headers: authHeaders(carol) }));
    expect(box.items.map((i) => [i.kind, i.user.displayName])).toEqual([
      ["link_joined", "Lee"],
      ["friend_accepted", "Kim"],
      ["challenge", "Alice"],
      ["challenge", "Alice"],
    ]);
    expect(box.items[0]).toMatchObject({ game: { id: gameA }, periodKey: TODAY });

    // Unfriending Alice and a block on Kim drop their rows.
    const [low, high] = alice < carol ? [alice, carol] : [carol, alice];
    await rows(`DELETE FROM friendships WHERE user_low = $1 AND user_high = $2`, [low, high]);
    await rows(`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [carol, kim]);
    const pruned = await json<InboxBody>(inboxRoutes.request("/", { headers: authHeaders(carol) }));
    expect(pruned.items.map((i) => i.kind)).toEqual(["link_joined"]);
  });

  it("counts unread since the last open, the same on home", async () => {
    const before = await json<InboxBody>(inboxRoutes.request("/", { headers: authHeaders(alice) }));
    expect(before.unreadCount).toBe(1);

    const opened = await json<{ openedAt: string }>(
      inboxRoutes.request("/opened", { method: "POST", headers: authHeaders(alice) }),
    );
    const box = await json<InboxBody>(inboxRoutes.request("/", { headers: authHeaders(alice) }));
    expect(box).toMatchObject({ unreadCount: 0, openedAt: opened.openedAt });
    expect(box.items).toHaveLength(1);
    const home = await json<{ inboxUnread: number }>(
      gameRoutes.request(`/?period=${TODAY}`, { headers: authHeaders(alice) }),
    );
    expect(home.inboxUnread).toBe(0);

    // Something new after the open is unread again.
    await new Promise((r) => setTimeout(r, 5));
    await score(leo, timeGame);
    await own(leo, timeGame);
    expect((await nudge(leo, alice, timeGame)).status).toBe(201);
    const again = await json<InboxBody>(inboxRoutes.request("/", { headers: authHeaders(alice) }));
    expect(again.unreadCount).toBe(1);
    const home2 = await json<{ inboxUnread: number }>(
      gameRoutes.request(`/?period=${TODAY}`, { headers: authHeaders(alice) }),
    );
    expect(home2.inboxUnread).toBe(1);
  });
});

describe("game read", () => {
  it("returns a game the viewer lacks, with friends who have it", async () => {
    const zoe = await makeUser("Zoe");
    const game = await createGame("Lacked");
    const has = await makeUser("Has");
    const alsoHas = await makeUser("Alsohas");
    const blocker = await makeUser("Blockr");
    const stranger = await makeUser("Strange");
    for (const f of [has, alsoHas, blocker]) await befriend(zoe, f);
    for (const u of [has, alsoHas, blocker, stranger]) await own(u, game);
    await rows(`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [zoe, blocker]);

    const res = await json<{
      game: { id: string; title: string };
      inLibrary: boolean;
      friendsWithGame: { id: string; displayName: string }[];
    }>(gameRoutes.request(`/${game}`, { headers: authHeaders(zoe) }));
    expect(res.game).toMatchObject({ id: game, title: "Lacked" });
    expect(res.inLibrary).toBe(false);
    expect(res.friendsWithGame).toEqual([
      { id: alsoHas, displayName: "Alsohas", avatarVersion: null },
      { id: has, displayName: "Has", avatarVersion: null },
    ]);

    await own(zoe, game);
    const mine = await json<{ inLibrary: boolean }>(
      gameRoutes.request(`/${game}`, { headers: authHeaders(zoe) }),
    );
    expect(mine.inLibrary).toBe(true);
  });

  it("404s an unknown game and leaves the literal routes alone", async () => {
    expect(
      (
        await gameRoutes.request(`/00000000-0000-4000-8000-00000000ffff`, {
          headers: authHeaders(alice),
        })
      ).status,
    ).toBe(404);
    expect((await gameRoutes.request(`/not-a-uuid`, { headers: authHeaders(alice) })).status).toBe(
      404,
    );
    const catalog = await json<{ games: unknown[] }>(
      gameRoutes.request("/catalog", { headers: authHeaders(alice) }),
    );
    expect(Array.isArray(catalog.games)).toBe(true);
    const discovery = await json<{ games: unknown[] }>(
      gameRoutes.request("/discovery", { headers: authHeaders(alice) }),
    );
    expect(Array.isArray(discovery.games)).toBe(true);
  });
});

describe("notification prefs", () => {
  it("reads pokesEnabled, writes it alone without touching reminders", async () => {
    const pat = await makeUser("Pat");
    const get = () =>
      json<{
        playReminderEnabled: boolean;
        playReminderHour: number | null;
        pokesEnabled: boolean;
      }>(meRoutes.request("/notification-prefs", { headers: authHeaders(pat) }));
    const put = (body: unknown) =>
      meRoutes.request("/notification-prefs", {
        method: "PUT",
        headers: authHeaders(pat),
        body: JSON.stringify(body),
      });

    expect(await get()).toMatchObject({ playReminderEnabled: false, pokesEnabled: true });

    await json(put({ playReminderEnabled: true, playReminderHour: 9 }));
    refreshReminderSlotsQuietly.mockClear();
    const off = await json<Record<string, unknown>>(put({ pokesEnabled: false }));
    expect(off).toEqual({ playReminderEnabled: true, playReminderHour: 9, pokesEnabled: false });
    expect(refreshReminderSlotsQuietly).not.toHaveBeenCalled();

    // Today's body (no pokesEnabled) leaves it as it is, and refreshes reminders.
    const old = await json<Record<string, unknown>>(
      put({ playReminderEnabled: false, playReminderHour: null }),
    );
    expect(old).toEqual({
      playReminderEnabled: false,
      playReminderHour: null,
      pokesEnabled: false,
    });
    expect(refreshReminderSlotsQuietly).toHaveBeenCalledTimes(1);
    expect(await get()).toMatchObject({ pokesEnabled: false });

    expect((await put({})).status).toBe(400);
    expect((await put({ pokesEnabled: "no" })).status).toBe(400);
    expect((await put({ playReminderEnabled: true, playReminderHour: null })).status).toBe(400);
  });
});

describe("pre-ship: the inbox badge at the switch", () => {
  it("B5: an account that never opened its inbox counts from the launch time, and the read writes nothing", async () => {
    const sender = await makeUser("Bsender");
    const fresh = await makeUser("Bfresh");
    const g = await createGame("Bgame");
    await befriend(sender, fresh);
    await own(fresh, g);
    await score(sender, g);
    // A poke from before the switch, which was pushed but never badged.
    await rows(
      `INSERT INTO game_nudges (sender_id, recipient_id, game_id, period_key, kind, created_at)
       VALUES ($1, $2, $3, $4, 'poke', now() - interval '2 days')`,
      [sender, fresh, g, TODAY],
    );
    const flag = () =>
      rows(`SELECT value FROM user_flags WHERE user_id = $1 AND key = 'inbox.opened'`, [fresh]);
    const unread = async () =>
      (
        await json<{ inboxUnread: number }>(
          gameRoutes.request(`/?period=${TODAY}`, { headers: authHeaders(fresh) }),
        )
      ).inboxUnread;

    // A launch long before the poke: the whole window counts.
    launch.at = LONG_AGO;
    expect(await unread()).toBe(1);

    launch.at = new Date(Date.now() - 86_400_000).toISOString();
    try {
      // Launched a day ago: the older poke does not badge...
      expect(await unread()).toBe(0);
      // ...the inbox still lists it...
      const box = await json<{ items: unknown[]; unreadCount: number }>(
        inboxRoutes.request("/", { headers: authHeaders(fresh) }),
      );
      expect(box.items).toHaveLength(1);
      // ...and the screen's own count agrees with the badge.
      expect(box.unreadCount).toBe(0);
      // ...and the first one after launch counts, even before the account's
      // first open (the launch-day case).
      const g2 = await createGame("Bgame2");
      await score(sender, g2);
      expect((await nudge(sender, fresh, g2)).status).toBe(201);
      expect(await unread()).toBe(1);
      // A read never writes the flag.
      expect(await flag()).toHaveLength(0);
      // A launch time that is not a date is ignored rather than breaking the read.
      launch.at = "not a date";
      expect(await unread()).toBe(2);
    } finally {
      launch.at = LONG_AGO;
    }
  });

  it("B6: the joins count only reads links young enough to have made an instant join", async () => {
    const challenger = await makeUser("Bchal");
    const joiner = await makeUser("Bjoin");
    const g = await createGame("Bjoingame");
    await befriend(challenger, joiner);
    // Stamp the flag a week ago so the whole window counts.
    await rows(`INSERT INTO user_flags (user_id, key, value) VALUES ($1, 'inbox.opened', $2)`, [
      challenger,
      JSON.stringify({ at: new Date(Date.now() - 8 * 86_400_000).toISOString() }),
    ]);
    const link = async (age: string) => {
      const [row] = await rows<{ id: string }>(
        `INSERT INTO challenge_links (token, challenger_id, game_id, period_key, created_at)
         VALUES (substr(md5(random()::text), 1, 10), $1, $2, $3, now() - $4::interval) RETURNING id`,
        [challenger, g, `2026-0${age.length}-01`, age],
      );
      return row?.id;
    };
    const young = await link("2 days");
    const ancient = await link("40 days");
    await rows(
      `INSERT INTO challenge_link_joins (link_id, user_id, friendship_created, created_at)
       VALUES ($1, $2, true, now() - interval '1 day')`,
      [young, joiner],
    );
    // Not a state an instant join can make (link 40 days old); it must not be read.
    const other = await makeUser("Bother");
    await befriend(challenger, other);
    await rows(
      `INSERT INTO challenge_link_joins (link_id, user_id, friendship_created, created_at)
       VALUES ($1, $2, true, now() - interval '1 day')`,
      [ancient, other],
    );
    const home = await json<{ inboxUnread: number }>(
      gameRoutes.request(`/?period=${TODAY}`, { headers: authHeaders(challenger) }),
    );
    expect(home.inboxUnread).toBe(1);
  });
});
