// HighScore 1.3.0 and 1.3.1 against the current server. Most iOS score posts
// still come from these binaries, and both run the OTA JS from e9b0e2b. Each
// call replays a request that JS makes, checks the reply against the shapes
// pinned in `./highscore-1.3.ts`, then makes the next call the client would.
// It goes through the real app, `requireAuth`, the session check and device
// sessions, on PGlite with the real migrations. Push and Discord calls go to
// recorders, so nothing is sent.

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";

// test-setup stubs the session check; refresh rotation needs the real one.
vi.unmock("../lib/sessionRevocation.js");

let testDb: ReturnType<typeof drizzle>;
vi.mock("../db/client.js", () => ({ getDb: () => testDb }));

const { sendExpoPushMessages } = vi.hoisted(() => ({
  sendExpoPushMessages: vi.fn(async (messages: { to: string }[]) => ({
    sent: messages.length,
    failed: 0,
    prunedTokens: [] as string[],
    outcomes: messages.map((m) => ({ to: m.to, status: "ok" as const })),
  })),
}));
vi.mock("../lib/expoPush.js", () => ({ sendExpoPushMessages }));
const notifyDiscord = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../lib/discord.js", () => ({ notifyDiscord }));

import { buildApp } from "../app.js";
import { resetConfigForTesting } from "../lib/config.js";
import { todayPeriodKey } from "../lib/gameShapes.js";
import {
  acceptFriendRequestResponseSchema,
  errorEnvelopeSchema,
  friendInviteResponseSchema,
  friendProfileResponseSchema,
  friendRequestPreviewSchema,
  gameShareLinkPreviewSchema,
  gameShareLinkResponseSchema,
  gamesResponseSchema,
  legacyAuthSchema,
  managedAuthSchema,
  nativeHeaders,
  pasteScoreBody,
  preV2AcceptFriendRequestResponseSchema,
  refreshBody,
  SOURCE,
  sendFriendRequestResponseSchema,
  sendNudgeResponseSchema,
  shareExtensionScoreBody,
  upsertScoreResponseSchema,
  wrongGameMoveBody,
} from "./highscore-1.3.js";

const app = buildApp();
const today = todayPeriodKey();
/** A Wordle share solved in `guesses` (the seeded parser reads "4/6" as 4). */
const wordle = (guesses: number) =>
  `Wordle 1,573 ${guesses}/6\n\n${"⬛🟨⬛⬛⬛\n".repeat(guesses - 1)}🟩🟩🟩🟩🟩`;

describe.each(["1.3.0", "1.3.1"] as const)("HighScore iOS %s", (appVersion) => {
  let client: PGlite;
  type Reply = { status: number; body: unknown; headers: Headers };

  async function call(
    method: string,
    path: string,
    token: string | null,
    body?: unknown,
    headerOptions?: Parameters<typeof nativeHeaders>[1],
  ): Promise<Reply> {
    const res = await app.request(path, {
      method,
      headers: nativeHeaders(token, { ...headerOptions, appVersion }),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  }

  /** The status and the pinned shape together, so a failure names the route. */
  function expectContract<T extends z.ZodType>(
    reply: Reply,
    status: number,
    schema: T,
    route: string,
  ): z.infer<T> {
    expect({ route, status: reply.status }).toEqual({ route, status });
    const parsed = schema.safeParse(reply.body);
    if (!parsed.success) {
      throw new Error(
        `${route} no longer matches HighScore ${SOURCE.ota}: ${parsed.error.message}`,
      );
    }
    return parsed.data;
  }

  async function sql<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
    return (await client.query<T>(query, params)).rows;
  }

  let seq = 0;
  /** A synthetic player signed in the way 1.3.x signs in: a managed native session. */
  async function player(name: string) {
    seq += 1;
    const reply = await call("POST", "/v1/auth/dev", null, {
      email: `legacy-1-3-${seq}@example.test`,
      displayName: name,
    });
    const auth = expectContract(reply, 200, managedAuthSchema, "POST /v1/auth/dev");
    // A fake device, so pokes have somewhere to go (the push sender is a recorder).
    await sql(
      "INSERT INTO push_tokens (user_id, expo_push_token, platform, timezone) VALUES ($1, $2, 'ios', 'UTC')",
      [auth.user.id, `ExponentPushToken[legacy13-${seq}]`],
    );
    return { id: auth.user.id, token: auth.token, refreshToken: auth.refreshToken };
  }

  let wordleId = "";

  beforeAll(async () => {
    process.env.STAGE = "local";
    process.env.DATABASE_URL = "postgres://test";
    process.env.SESSION_SECRET = "x".repeat(32);
    process.env.DEV_AUTH_ENABLED = "1";
    process.env.LOG_LEVEL = "error";
    process.env.GAME_RECOGNITION = "off";
    // Production defaults (lib/config.ts): code parsing and teach v2 on.
    delete process.env.GAME_CODE_PARSING;
    delete process.env.GAME_TEACH;
    delete process.env.OPENAI_API_KEY;
    delete process.env.TYPESAFE_API_KEY;
    resetConfigForTesting();
    client = new PGlite();
    testDb = drizzle(client);
    await migrate(testDb, { migrationsFolder: "./drizzle" });
    const [row] = await sql<{ id: string }>("SELECT id FROM games WHERE game_key = 'wordle'");
    if (!row) throw new Error("no seeded Wordle");
    wordleId = row.id;
  }, 60_000);

  afterEach(() => {
    vi.useRealTimers();
    delete process.env.GAME_CODE_PARSING;
    delete process.env.GAME_TEACH;
    resetConfigForTesting();
  });

  afterAll(async () => {
    await client.close();
    delete process.env.DEV_AUTH_ENABLED;
    resetConfigForTesting();
  });

  describe(`HighScore 1.3.x (OTA ${SOURCE.ota}) managed native sessions`, () => {
    it("rotates, re-issues after a lost response, and signs out only on a real replay", async () => {
      const me = await player("Rota Refresh");
      const games = await call("GET", `/v1/games?period=${today}`, me.token);
      expect(
        expectContract(games, 200, gamesResponseSchema, "GET /v1/games").capabilities?.teach,
      ).toBe(true);

      // Step past the 10-second duplicate window, so only the lost-response rule can apply.
      vi.useFakeTimers({ toFake: ["Date"] });
      const step = () => vi.setSystemTime(Date.now() + 60_000);

      step();
      const first = await call("POST", "/v1/auth/refresh", null, refreshBody(me.refreshToken));
      const rotated = expectContract(first, 200, managedAuthSchema, "POST /v1/auth/refresh");
      expect(first.headers.get("Cache-Control")).toBe("no-store");
      expect(rotated.refreshToken).not.toBe(me.refreshToken);
      expect(rotated.user.id).toBe(me.id);

      // The reply was lost: the app retries with the token it still has stored.
      step();
      const retry = await call("POST", "/v1/auth/refresh", null, refreshBody(me.refreshToken));
      const reissued = expectContract(retry, 200, managedAuthSchema, "POST /v1/auth/refresh retry");
      expect(reissued.refreshToken).toBe(rotated.refreshToken);
      expect((await call("GET", `/v1/games?period=${today}`, reissued.token)).status).toBe(200);

      // Once the new access token has been used, the old refresh token is a replay.
      step();
      const replay = await call("POST", "/v1/auth/refresh", null, refreshBody(me.refreshToken));
      // 401 is the only status that makes 1.3.x clear credentials (useAuth.tsx, authBootstrap.ts).
      expectContract(replay, 401, errorEnvelopeSchema, "POST /v1/auth/refresh replay");
      expect((await call("GET", `/v1/games?period=${today}`, reissued.token)).status).toBe(401);
      const after = await call(
        "POST",
        "/v1/auth/refresh",
        null,
        refreshBody(reissued.refreshToken),
      );
      expectContract(after, 401, errorEnvelopeSchema, "POST /v1/auth/refresh after revoke");
    });

    it("upgrades a stored legacy token once, and never lets a managed token mint another session", async () => {
      // An install that signed in before managed sessions holds only an access token.
      const legacy = await call(
        "POST",
        "/v1/auth/dev",
        null,
        { email: "legacy-1-3-upgrade@example.test", displayName: "Lee Gacy" },
        { sessionVersion: null },
      );
      const stored = expectContract(legacy, 200, legacyAuthSchema, "POST /v1/auth/dev (legacy)");
      expect(stored).not.toHaveProperty("refreshToken");

      // resolveBootstrapSession (authBootstrap.ts@e9b0e2b) calls /session with authRetry off.
      const upgrade = await call("POST", "/v1/auth/session", stored.token);
      const managed = expectContract(upgrade, 200, managedAuthSchema, "POST /v1/auth/session");
      const again = await call("POST", "/v1/auth/session", managed.token);
      expectContract(again, 401, errorEnvelopeSchema, "POST /v1/auth/session (managed token)");
    });
  });

  describe(`HighScore 1.3.x (OTA ${SOURCE.ota}) score posts`, () => {
    const scoreRows = async (userId: string) =>
      sql<{ score_value: string | null; created_at: Date; entry_source: string | null }>(
        "SELECT score_value, created_at, entry_source FROM game_scores WHERE user_id = $1 AND game_id = $2 AND period_key = $3",
        [userId, wordleId, today],
      );

    it("posts without any revision, survives a duplicate retry, and lets a later post replace it", async () => {
      const me = await player("Pat Paste");
      const route = "PUT /v1/games/:id/scores";

      const posted = await call(
        "PUT",
        `/v1/games/${wordleId}/scores`,
        me.token,
        pasteScoreBody(today, wordle(4)),
      );
      const first = expectContract(posted, 200, upsertScoreResponseSchema, route);
      expect(first.score).toMatchObject({
        gameId: wordleId,
        userId: me.id,
        periodKey: today,
        scoreValue: 4,
      });
      expect(first.standings?.entries).toEqual([
        expect.objectContaining({ userId: me.id, scoreValue: 4, rank: 1 }),
      ]);

      // apiRequest replays the same body after a refresh or a dropped reply.
      const retried = await call(
        "PUT",
        `/v1/games/${wordleId}/scores`,
        me.token,
        pasteScoreBody(today, wordle(4)),
      );
      const second = expectContract(retried, 200, upsertScoreResponseSchema, `${route} (retry)`);
      expect(second.score).toMatchObject({ scoreValue: 4, createdAt: first.score.createdAt });
      expect(await scoreRows(me.id)).toHaveLength(1);

      // These clients have nothing to send as a precondition: their later post replaces the score.
      const replaced = await call(
        "PUT",
        `/v1/games/${wordleId}/scores`,
        me.token,
        pasteScoreBody(today, wordle(3)),
      );
      expect(
        expectContract(replaced, 200, upsertScoreResponseSchema, `${route} (replace)`).score
          .scoreValue,
      ).toBe(3);
      expect(await scoreRows(me.id)).toEqual([expect.objectContaining({ score_value: "3" })]);
    });

    it("records the first share-extension post once across retries", async () => {
      const me = await player("Sha Rex");
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const reply = await call(
          "PUT",
          `/v1/games/${wordleId}/scores`,
          me.token,
          shareExtensionScoreBody(today, wordle(5)),
        );
        expectContract(
          reply,
          200,
          upsertScoreResponseSchema,
          "PUT /v1/games/:id/scores (share extension)",
        );
      }
      expect(await scoreRows(me.id)).toEqual([
        expect.objectContaining({ entry_source: "share_extension" }),
      ]);
      const flags = await sql(
        "SELECT 1 FROM user_flags WHERE user_id = $1 AND key = 'games.share-extension-score'",
        [me.id],
      );
      expect(flags).toHaveLength(1);
    });

    it("still accepts the teach fields under the code-parsing and teach kill switches", async () => {
      process.env.GAME_TEACH = "off";
      process.env.GAME_CODE_PARSING = "off";
      resetConfigForTesting();
      const me = await player("Kil Switch");
      const [other] = await sql<{ id: string }>(
        "INSERT INTO games (title, url, normalized_url) VALUES ('Other', 'https://other.example', 'other.example') RETURNING id",
      );
      // The legacy handler ignores `previewSeen` and `wrongGame`; it must not reject them.
      const reply = await call(
        "PUT",
        `/v1/games/${wordleId}/scores`,
        me.token,
        wrongGameMoveBody(today, wordle(2), other?.id ?? ""),
      );
      expect(
        expectContract(
          reply,
          200,
          upsertScoreResponseSchema,
          "PUT /v1/games/:id/scores (kill switch)",
        ).score.scoreValue,
      ).toBe(2);
    });
  });

  describe(`HighScore 1.3.x (OTA ${SOURCE.ota}) friends, play links and pokes`, () => {
    const pushes = () => sendExpoPushMessages.mock.calls.flatMap(([messages]) => messages);

    it("accepts an invite at once inside the limits, otherwise sends a request in the shape each client reads", async () => {
      const inviter = await player("Ivy Inviter");
      const quick = await player("Quin Quick");
      const late = await player("Lou Late");
      const oldJs = await player("Ola Oldjs");

      const minted = await call("POST", "/v1/friends/invite", inviter.token);
      const invite = expectContract(
        minted,
        201,
        friendInviteResponseSchema,
        "POST /v1/friends/invite",
      );
      const preview = await call("GET", `/v1/friends/requests/${invite.token}`, quick.token);
      expectContract(preview, 200, friendRequestPreviewSchema, "GET /v1/friends/requests/:token");

      const accepted = await call(
        "POST",
        `/v1/friends/requests/${invite.token}/accept?pending=1`,
        quick.token,
      );
      const instant = expectContract(
        accepted,
        200,
        acceptFriendRequestResponseSchema,
        "accept (instant)",
      );
      expect(instant).toMatchObject({ status: "accepted", friend: { userId: inviter.id } });

      // Outside the use window an invite becomes an ordinary friend request.
      await sql(
        "UPDATE friend_requests SET created_at = now() - interval '7 days' WHERE token = $1",
        [invite.token],
      );
      const pending = await call(
        "POST",
        `/v1/friends/requests/${invite.token}/accept?pending=1`,
        late.token,
      );
      const sent = expectContract(
        pending,
        200,
        acceptFriendRequestResponseSchema,
        "accept (pending)",
      );
      expect(sent).toMatchObject({ status: "pending", friend: { userId: inviter.id } });

      // JS from before pokes v2 (friends.ts@2e1fb9e^) treats any 2xx as "friends now",
      // so it gets a refusal it can show, and the request is still sent.
      const refused = await call(
        "POST",
        `/v1/friends/requests/${invite.token}/accept`,
        oldJs.token,
      );
      const envelope = expectContract(refused, 409, errorEnvelopeSchema, "accept (pre-v2 JS)");
      expect(envelope.error).toMatch(/^Friend request sent\./);
      expect(preV2AcceptFriendRequestResponseSchema.safeParse(refused.body).success).toBe(false);
      const inbound = await sql(
        "SELECT 1 FROM friend_requests WHERE inviter_id = $1 AND invitee_id = $2 AND status = 'pending'",
        [oldJs.id, inviter.id],
      );
      expect(inbound).toHaveLength(1);
    });

    it("turns an old play link into a pending request, then pokes and challenges between friends", async () => {
      const sharer = await player("Sam Sharer");
      const holder = await player("Hal Holder");

      const minted = await call("POST", "/v1/game-share", sharer.token);
      const link = expectContract(minted, 201, gameShareLinkResponseSchema, "POST /v1/game-share");
      const landing = await call("GET", `/v1/game-share/${link.token}`, holder.token);
      expect(
        expectContract(landing, 200, gameShareLinkPreviewSchema, "GET /v1/game-share/:token")
          .viewer,
      ).toEqual({
        isSelf: false,
        isFriend: false,
      });
      const profile = await call(
        "GET",
        `/v1/friends/users/${sharer.id}?period=${today}&via=${link.token}`,
        holder.token,
      );
      expect(
        expectContract(profile, 200, friendProfileResponseSchema, "GET /v1/friends/users/:id?via")
          .relationship,
      ).toBe("none");

      // Since #749 a play link no longer forms the friendship by itself.
      const request = await call("POST", "/v1/friends/requests", holder.token, {
        userId: sharer.id,
        via: link.token,
      });
      expect(
        expectContract(request, 201, sendFriendRequestResponseSchema, "POST /v1/friends/requests"),
      ).toEqual({
        status: "pending",
        friend: null,
      });
      const accept = await call(
        "POST",
        `/v1/friends/requests/user/${holder.id}/accept`,
        sharer.token,
      );
      expectContract(
        accept,
        200,
        acceptFriendRequestResponseSchema,
        "POST /v1/friends/requests/user/:id/accept",
      );

      // A poke needs both scores; the holder has not posted yet, so this one is a challenge.
      await call(
        "PUT",
        `/v1/games/${wordleId}/scores`,
        sharer.token,
        pasteScoreBody(today, wordle(4)),
      );
      sendExpoPushMessages.mockClear();
      const challenge = await call("POST", `/v1/games/${wordleId}/nudges`, sharer.token, {
        userId: holder.id,
        periodKey: today,
      });
      expect(
        expectContract(challenge, 201, sendNudgeResponseSchema, "POST /v1/games/:id/nudges").kind,
      ).toBe("challenge");

      await call(
        "PUT",
        `/v1/games/${wordleId}/scores`,
        holder.token,
        pasteScoreBody(today, wordle(5)),
      );
      const poke = await call("POST", `/v1/games/${wordleId}/nudges`, holder.token, {
        userId: sharer.id,
        periodKey: today,
      });
      const poked = expectContract(
        poke,
        201,
        sendNudgeResponseSchema,
        "POST /v1/games/:id/nudges (poke)",
      );
      expect(poked).toMatchObject({ kind: "poke", nudges: { nudgedUserIds: [sharer.id] } });
      expect(pushes().map((m) => m.to)).toEqual([
        expect.stringContaining("ExponentPushToken[legacy13-"),
        expect.stringContaining("ExponentPushToken[legacy13-"),
      ]);

      // Tapping again (or a retried send) is refused with a reason, not sent twice.
      const twice = await call("POST", `/v1/games/${wordleId}/nudges`, holder.token, {
        userId: sharer.id,
        periodKey: today,
      });
      expectContract(twice, 409, errorEnvelopeSchema, "POST /v1/games/:id/nudges (again)");
      expect(twice.body).toMatchObject({ details: { reason: "already_nudged" } });
      expect(pushes()).toHaveLength(2);
    });

    it("sends for a player whose device is not registered, and keeps telling 1.3.x it may send", async () => {
      // 1.3.x holds a send behind its "turn on notifications" sheet whenever a
      // read says `canSend: false` or the send answers `sender_unreachable`.
      // Since Dec 2026 the server asks nothing of the sender, so the old JS
      // sends on the first tap too. Only the recipient's device gets a push.
      const sender = await player("Nona Nodevice");
      const friend = await player("Fay Friend");
      await sql("DELETE FROM push_tokens WHERE user_id = $1", [sender.id]);
      const invite = friendInviteResponseSchema.parse(
        (await call("POST", "/v1/friends/invite", sender.token)).body,
      );
      await call("POST", `/v1/friends/requests/${invite.token}/accept?pending=1`, friend.token);
      for (const p of [sender, friend]) {
        await call(
          "PUT",
          `/v1/games/${wordleId}/scores`,
          p.token,
          pasteScoreBody(today, wordle(4)),
        );
      }

      // The three reads the old sender takes `canSend` from.
      const home = await call("GET", `/v1/games?period=${today}`, sender.token);
      expectContract(home, 200, gamesResponseSchema, "GET /v1/games");
      expect(home.body).toMatchObject({ nudges: { canSend: true } });
      const board = await call(
        "GET",
        `/v1/games/${wordleId}/leaderboard?period=${today}`,
        sender.token,
      );
      expect(board.body).toMatchObject({ nudges: { canSend: true } });
      const menu = await call(
        "GET",
        `/v1/games/${wordleId}/challenge-candidates?periodKey=${today}`,
        sender.token,
      );
      expect(menu.body).toMatchObject({ allowance: { canSend: true } });

      sendExpoPushMessages.mockClear();
      const poke = await call("POST", `/v1/games/${wordleId}/nudges`, sender.token, {
        userId: friend.id,
        periodKey: today,
      });
      const poked = expectContract(
        poke,
        201,
        sendNudgeResponseSchema,
        "POST /v1/games/:id/nudges (no sender device)",
      );
      expect(poked).toMatchObject({
        kind: "poke",
        nudges: { canSend: true, nudgedUserIds: [friend.id] },
      });
      expect(pushes().map((m) => m.to)).toEqual([
        expect.stringContaining("ExponentPushToken[legacy13-"),
      ]);
      expect(await sql("SELECT 1 FROM push_tokens WHERE user_id = $1", [sender.id])).toEqual([]);
    });

    it("hides a blocker from every 1.3.x path the blocked player can still reach", async () => {
      const blocker = await player("Bea Blocker");
      const blocked = await player("Bo Blocked");
      const invite = friendInviteResponseSchema.parse(
        (await call("POST", "/v1/friends/invite", blocker.token)).body,
      );
      const playLink = gameShareLinkResponseSchema.parse(
        (await call("POST", "/v1/game-share", blocker.token)).body,
      );
      await call("POST", `/v1/friends/requests/${invite.token}/accept?pending=1`, blocked.token);
      await call(
        "PUT",
        `/v1/games/${wordleId}/scores`,
        blocker.token,
        pasteScoreBody(today, wordle(3)),
      );

      const reverse = gameShareLinkResponseSchema.parse(
        (await call("POST", "/v1/game-share", blocked.token)).body,
      );
      const block = await call("POST", `/v1/users/${blocked.id}/block`, blocker.token);
      expect({ status: block.status, body: block.body }).toEqual({
        status: 201,
        body: { ok: true },
      });
      sendExpoPushMessages.mockClear();

      const refusals: [string, Reply][] = [
        ["play link", await call("GET", `/v1/game-share/${playLink.token}`, blocked.token)],
        ["reverse play link", await call("GET", `/v1/game-share/${reverse.token}`, blocker.token)],
        [
          "nudge",
          await call("POST", `/v1/games/${wordleId}/nudges`, blocked.token, {
            userId: blocker.id,
            periodKey: today,
          }),
        ],
        [
          "invite accept",
          await call(
            "POST",
            `/v1/friends/requests/${invite.token}/accept?pending=1`,
            blocked.token,
          ),
        ],
        [
          "play-link request",
          await call("POST", "/v1/friends/requests", blocked.token, {
            userId: blocker.id,
            via: playLink.token,
          }),
        ],
        [
          "play-link profile",
          await call(
            "GET",
            `/v1/friends/users/${blocker.id}?period=${today}&via=${playLink.token}`,
            blocked.token,
          ),
        ],
      ];
      for (const [path, reply] of refusals) expectContract(reply, 404, errorEnvelopeSchema, path);

      // The blocked player's own post comes back without the blocker on the board.
      const post = await call(
        "PUT",
        `/v1/games/${wordleId}/scores`,
        blocked.token,
        pasteScoreBody(today, wordle(4)),
      );
      const standings = expectContract(
        post,
        200,
        upsertScoreResponseSchema,
        "PUT /v1/games/:id/scores (blocked)",
      ).standings;
      expect(standings?.entries.map((e) => e.userId)).toEqual([blocked.id]);
      expect(sendExpoPushMessages).not.toHaveBeenCalled();
    });
  });

  describe("the pinned shapes catch an incompatible server change", () => {
    // Deliberate breaks of real server replies: each must fail the client's schema.
    it("rejects a refresh without a refresh token, a renamed friend status and a non-envelope error", async () => {
      const me = await player("Mut Ation");
      const reply = await call("POST", "/v1/auth/refresh", null, refreshBody(me.refreshToken));
      const { refreshToken: _dropped, ...withoutRefresh } = managedAuthSchema.parse(reply.body);
      expect(managedAuthSchema.safeParse(reply.body).success).toBe(true);
      expect(managedAuthSchema.safeParse(withoutRefresh).success).toBe(false);

      const friend = { userId: me.id, displayName: "x", friendsSince: new Date().toISOString() };
      expect(
        acceptFriendRequestResponseSchema.safeParse({ friend, status: "pending" }).success,
      ).toBe(true);
      expect(
        acceptFriendRequestResponseSchema.safeParse({ friend, status: "requested" }).success,
      ).toBe(false);
      expect(errorEnvelopeSchema.safeParse({ message: "Friend request sent." }).success).toBe(
        false,
      );
    });
  });
});
