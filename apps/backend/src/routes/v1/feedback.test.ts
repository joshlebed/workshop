// In-app feedback: the write (`POST /v1/feedback`) through the real app so the
// request headers reach the row, and the admin triage list
// (`GET` / `PATCH /v1/admin/feedback`). Real SQL against PGlite with the
// actual drizzle/ migrations.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { AdminFeedbackItem, AdminFeedbackListResponse } from "@workshop/shared/feedback";
import {
  FEEDBACK_DAILY_LIMIT,
  FEEDBACK_IMAGE_MAX_BYTES,
  FEEDBACK_MAX_LENGTH,
  FEEDBACK_PAGE_SIZE,
} from "@workshop/shared/feedback";
import type { DeskThread, IssueDetails, IssuePage, QueuePage } from "@workshop/shared/feedbackDesk";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "../../lib/config.js";
import { signSession } from "../../lib/session.js";

let testDb: ReturnType<typeof drizzle>;

vi.mock("../../db/client.js", () => ({
  getDb: () => testDb,
}));

import { buildApp } from "../../app.js";

const adminId = "00000000-0000-4000-8000-000000000801";
const playerId = "00000000-0000-4000-8000-000000000802";
const otherId = "00000000-0000-4000-8000-000000000803";

const app = buildApp();

function headers(token: string | null, extra: Record<string, string> = {}): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

const HIGHSCORE_IOS = {
  "X-Workshop-Client": "highscore",
  "X-Workshop-Platform": "ios",
  "X-Workshop-App-Version": "1.3.0",
};

async function rows<T = Record<string, unknown>>(query: string, params: unknown[] = []) {
  const client = (testDb as unknown as { $client: PGlite }).$client;
  return (await client.query<T>(query, params)).rows;
}

function send(
  body: unknown,
  token: string | null = signSession(playerId),
  extra: Record<string, string> = HIGHSCORE_IOS,
) {
  return app.request("/v1/feedback", {
    method: "POST",
    headers: headers(token, extra),
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function list(query = "", token = signSession(adminId)): Promise<AdminFeedbackListResponse> {
  const res = await app.request(`/v1/admin/feedback${query}`, { headers: headers(token) });
  expect(res.status).toBe(200);
  return (await res.json()) as AdminFeedbackListResponse;
}

function patch(id: string, body: unknown, token = signSession(adminId)) {
  return app.request(`/v1/admin/feedback/${id}`, {
    method: "PATCH",
    headers: headers(token),
    body: JSON.stringify(body),
  });
}

let gameId: string;

beforeAll(async () => {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(32);
  process.env.LOG_LEVEL = "error";
  resetConfigForTesting();
  testDb = drizzle(new PGlite());
  await migrate(testDb, { migrationsFolder: "./drizzle" });
  await rows(
    `INSERT INTO users (id, email, display_name) VALUES
       ($1, 'joshlebed@gmail.com', 'Josh'),
       ($2, 'player@example.com', 'Player'),
       ($3, 'other@example.com', 'aaron')`,
    [adminId, playerId, otherId],
  );
  const [game] = await rows<{ id: string }>(
    `INSERT INTO games (title, url, normalized_url)
     VALUES ('Wordle', 'https://w.example', 'w.example') RETURNING id`,
  );
  gameId = game?.id ?? "";
}, 60_000);

beforeEach(async () => {
  await rows(`DELETE FROM feedback`);
  await rows(`DELETE FROM rate_limits`);
});

describe("POST /v1/feedback", () => {
  it("stores the text with its context and the request's client", async () => {
    const res = await send({
      body: "  The board is great.\nMore games please.  ",
      screen: "/games/[id]",
      gameId,
      periodKey: "2026-12-06",
    });
    expect(res.status).toBe(201);
    const { feedbackId } = (await res.json()) as { feedbackId: string };
    expect(await rows(`SELECT * FROM feedback`)).toMatchObject([
      {
        id: feedbackId,
        user_id: playerId,
        body: "The board is great.\nMore games please.",
        status: "new",
        admin_note: null,
        screen: "/games/[id]",
        game_id: gameId,
        period_key: "2026-12-06",
        client: "highscore",
        platform: "ios",
        app_version: "1.3.0",
      },
    ]);
  });

  it("needs a session", async () => {
    expect((await send({ body: "hello" }, null)).status).toBe(401);
    expect(await rows(`SELECT 1 FROM feedback`)).toHaveLength(0);
  });

  it("refuses empty, whitespace-only, over-long and non-JSON bodies", async () => {
    for (const body of [
      { body: "" },
      { body: "   \n\t " },
      { body: "x".repeat(FEEDBACK_MAX_LENGTH + 1) },
      { body: 42 },
      {},
      "not json",
    ]) {
      expect((await send(body)).status).toBe(400);
    }
    expect(await rows(`SELECT 1 FROM feedback`)).toHaveLength(0);
  });

  it("accepts exactly the longest text and strips NUL bytes", async () => {
    expect((await send({ body: "x".repeat(FEEDBACK_MAX_LENGTH) })).status).toBe(201);
    expect((await send({ body: "a\u0000b" })).status).toBe(201);
    const stored = await rows<{ body: string }>(`SELECT body FROM feedback ORDER BY length(body)`);
    expect(stored[0]?.body).toBe("ab");
    expect(stored[1]?.body).toHaveLength(FEEDBACK_MAX_LENGTH);
  });

  it("never refuses feedback over bad context", async () => {
    const res = await send({
      body: "still counts",
      screen: "s".repeat(500),
      gameId: "not-a-uuid",
      periodKey: "has spaces!",
    });
    expect(res.status).toBe(201);
    const gone = await send({
      body: "game was deleted",
      gameId: "00000000-0000-4000-8000-00000000dead",
      screen: 12,
    });
    expect(gone.status).toBe(201);
    const stored = await rows<{ body: string; screen: string | null }>(
      `SELECT body, screen, game_id, period_key FROM feedback ORDER BY created_at, body`,
    );
    expect(stored).toHaveLength(2);
    for (const row of stored) expect(row).toMatchObject({ game_id: null, period_key: null });
    const screens = stored.map((row) => row.screen);
    expect(screens).toContain(null);
    expect(screens.find((s) => s !== null)).toHaveLength(200);
  });

  it("works with no client headers at all", async () => {
    expect((await send({ body: "from curl" }, signSession(playerId), {})).status).toBe(201);
    expect(await rows(`SELECT client, platform, app_version FROM feedback`)).toEqual([
      { client: null, platform: null, app_version: null },
    ]);
  });

  it("records the admin as the writer while impersonating", async () => {
    const token = signSession(playerId, { impersonatorUserId: adminId });
    expect((await send({ body: "testing as a player" }, token)).status).toBe(201);
    expect(await rows(`SELECT user_id FROM feedback`)).toEqual([{ user_id: adminId }]);
  });

  it(`stops one account at ${FEEDBACK_DAILY_LIMIT} a day and leaves others alone`, async () => {
    for (let i = 0; i < FEEDBACK_DAILY_LIMIT; i++) {
      expect((await send({ body: `note ${i}` })).status).toBe(201);
    }
    const over = await send({ body: "one too many" });
    expect(over.status).toBe(429);
    expect(((await over.json()) as { code: string }).code).toBe("RATE_LIMITED");
    expect((await send({ body: "someone else" }, signSession(otherId))).status).toBe(201);
    expect(await rows(`SELECT 1 FROM feedback`)).toHaveLength(FEEDBACK_DAILY_LIMIT + 1);
  });

  it("is deleted with the account, and survives its game being deleted", async () => {
    const [tempUser] = await rows<{ id: string }>(
      `INSERT INTO users (email, display_name) VALUES ('temp@example.com', 'Temp') RETURNING id`,
    );
    const [tempGame] = await rows<{ id: string }>(
      `INSERT INTO games (title, url, normalized_url)
       VALUES ('Temp', 'https://t.example', 't.example') RETURNING id`,
    );
    const token = signSession(tempUser?.id ?? "");
    expect((await send({ body: "about temp", gameId: tempGame?.id }, token)).status).toBe(201);
    await rows(`DELETE FROM games WHERE id = $1`, [tempGame?.id]);
    expect(await rows(`SELECT game_id FROM feedback`)).toEqual([{ game_id: null }]);
    await rows(`DELETE FROM users WHERE id = $1`, [tempUser?.id]);
    expect(await rows(`SELECT 1 FROM feedback`)).toHaveLength(0);
  });
});

// A PNG the upload accepts: signature, header, one text chunk to be stripped,
// data, end. (Chunk checksums are not verified.)
function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}
function png(seed: string, width = 100, height = 200): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("tEXt", Buffer.from("Location\0my home address")),
    pngChunk("IDAT", Buffer.from(seed)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
const dataUrl = (bytes: Buffer, type = "png") =>
  `data:image/${type};base64,${bytes.toString("base64")}`;
const onDisk = (key: string) => join(process.env.IMAGE_STORAGE_DIR ?? "", key);

function upload(image: unknown, token: string | null = signSession(playerId)) {
  return app.request("/v1/feedback/images", {
    method: "POST",
    headers: headers(token, HIGHSCORE_IOS),
    body: JSON.stringify({ image }),
  });
}

describe("feedback images", () => {
  it("stores an uploaded image without its metadata and serves it by key", async () => {
    const res = await upload(dataUrl(png("first")));
    expect(res.status).toBe(201);
    const { key, url } = (await res.json()) as { key: string; url: string };
    expect(key).toMatch(new RegExp(`^feedback/${playerId}/[0-9a-f]{16}\\.png$`));
    expect(url.endsWith(`/v1/images/${key}`)).toBe(true);

    const stored = readFileSync(onDisk(key));
    expect(stored.toString("latin1")).not.toContain("my home address");
    expect(stored.toString("latin1")).toContain("first");

    const served = await app.request(`/v1/images/${key}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("image/png");
    expect(Buffer.from(await served.arrayBuffer())).toEqual(stored);
  });

  it("reads the format from the bytes, not the label (iOS sends JPEG labelled PNG)", async () => {
    // expo-image-picker on iOS always encodes base64 as JPEG, while the asset's
    // mimeType still says image/png for a screenshot.
    const jpeg = Buffer.from([
      0xff,
      0xd8, // SOI
      0xff,
      0xc0,
      0x00,
      0x0b,
      0x08,
      0x00,
      0x10,
      0x00,
      0x10,
      0x01,
      0x01,
      0x11,
      0x00, // SOF0 16x16
      0xff,
      0xda,
      0x00,
      0x08,
      0x01,
      0x01,
      0x00,
      0x00,
      0x3f,
      0x00,
      0xd2,
      0xcf,
      0x20, // SOS + data
      0xff,
      0xd9, // EOI
    ]);
    const asPng = await upload(dataUrl(jpeg, "png"));
    expect(asPng.status).toBe(201);
    expect(((await asPng.json()) as { key: string }).key).toMatch(/\.jpg$/);

    const asJpeg = await upload(dataUrl(png("x"), "jpeg"));
    expect(asJpeg.status).toBe(201);
    expect(((await asJpeg.json()) as { key: string }).key).toMatch(/\.png$/);
  });

  it("refuses what is not a PNG or JPEG, what is too large, and the signed-out", async () => {
    expect((await upload(dataUrl(png("x")), null)).status).toBe(401);
    for (const bad of [
      "not a data url",
      "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      dataUrl(Buffer.from("GIF89a not accepted"), "gif"),
      dataUrl(Buffer.from("plain text labelled as a png")),
      dataUrl(png("x", 20_000, 10)), // declares an enormous picture
      42,
    ]) {
      const res = await upload(bad);
      expect(res.status).toBe(400);
    }
    const big = await upload(dataUrl(png("y".repeat(FEEDBACK_IMAGE_MAX_BYTES))));
    expect(big.status).toBe(400);
    expect(((await big.json()) as { details?: { code?: string } }).details?.code).toBe(
      "IMAGE_TOO_LARGE",
    );
  });

  it("attaches the writer's own images to feedback and drops anyone else's", async () => {
    const mine = (await (await upload(dataUrl(png("mine")))).json()) as { key: string };
    const theirs = (await (await upload(dataUrl(png("theirs")), signSession(otherId))).json()) as {
      key: string;
    };

    const res = await send({
      body: "see the screenshot",
      imageKeys: [mine.key, theirs.key, "feedback/../../etc/passwd", mine.key],
    });
    expect(res.status).toBe(201);
    expect(await rows(`SELECT image_keys FROM feedback`)).toEqual([{ image_keys: [mine.key] }]);

    // A malformed list never refuses the message.
    expect((await send({ body: "no images after all", imageKeys: "nope" })).status).toBe(201);

    const page = await list();
    const withImage = page.items.find((item) => item.body === "see the screenshot");
    expect(withImage?.images).toHaveLength(1);
    expect(withImage?.images?.[0]?.endsWith(`/v1/images/${mine.key}`)).toBe(true);
    expect(page.items.find((item) => item.body === "no images after all")?.images).toEqual([]);
  });

  it("deletes the image files with the account", async () => {
    const [temp] = await rows<{ id: string }>(
      `INSERT INTO users (email, display_name) VALUES ('img@example.com', 'Img') RETURNING id`,
    );
    const token = signSession(temp?.id ?? "");
    const { key } = (await (await upload(dataUrl(png("to be deleted")), token)).json()) as {
      key: string;
    };
    expect((await send({ body: "with image", imageKeys: [key] }, token)).status).toBe(201);
    expect(existsSync(onDisk(key))).toBe(true);

    const gone = await app.request("/v1/users/me", { method: "DELETE", headers: headers(token) });
    expect(gone.status).toBe(200);
    expect(existsSync(onDisk(key))).toBe(false);
    expect(await rows(`SELECT 1 FROM feedback WHERE user_id = $1`, [temp?.id])).toHaveLength(0);
  });
});

describe("admin triage", () => {
  async function seed(body: string, userId: string, createdAt: string, status = "new") {
    const [row] = await rows<{ id: string }>(
      `INSERT INTO feedback (user_id, body, status, created_at, updated_at, game_id, screen, client)
       VALUES ($1, $2, $3, $4, $4, $5, '/', 'highscore') RETURNING id`,
      [userId, body, status, createdAt, gameId],
    );
    return row?.id ?? "";
  }

  const endpoint = "/v1/admin/feedback-desk";
  function write(body: unknown, user = adminId) {
    return app.request(endpoint, {
      method: "POST",
      headers: headers(signSession(user)),
      body: JSON.stringify(body),
    });
  }
  async function read<T>(suffix = "") {
    const res = await app.request(endpoint + suffix, { headers: headers(signSession(adminId)) });
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  }
  it("gates reads and writes, uses stable cursors under ties and searches the full history", async () => {
    expect((await app.request(endpoint, { headers: headers(signSession(playerId)) })).status).toBe(
      403,
    );
    expect((await write({}, playerId)).status).toBe(403);
    await rows(
      `insert into feedback(user_id,body) select $1,'Trial '||x from generate_series(1,45) x`,
      [playerId],
    );
    const first = await read<QueuePage>();
    expect(first.items).toHaveLength(40);
    expect(first.counts.inbox).toBe(45);
    const next = await read<QueuePage>(`?after=${first.next}`);
    expect(next.next).toBeNull();
    expect(new Set([...first.items, ...next.items].map((i) => i.id)).size).toBe(45);
    const id = first.items[0]?.id;
    await rows(
      "insert into player_messages(user_id,feedback_id,from_admin,body) values ($1,$2,true,'reproduction')",
      [playerId, id],
    );
    expect((await read<QueuePage>("?q=production")).items).toMatchObject([{ id }]);
    expect((await read<QueuePage>("?q=%25")).items).toEqual([]);
  });

  it("returns due reminders, reopens a closed thread on reply and preserves the first waiting time", async () => {
    const id = await seed("thread", playerId, "2025-01-01", "planned");
    const triage = {
      kind: "triage",
      id,
      revision: 0,
      state: "team",
      adminNote: "private",
      claim: true,
      reviewAt: new Date(Date.now() + 3600000).toISOString(),
    };
    expect((await write(triage)).status).toBe(200);
    expect((await write(triage)).status).toBe(409);
    expect((await read<QueuePage>()).items).toHaveLength(0);
    expect((await read<QueuePage>("?filter=waiting")).items).toMatchObject([{ id, owner: "Josh" }]);
    await rows("update feedback set review_at=now()-interval '1 hour' where id=$1", [id]);
    expect((await read<QueuePage>()).items).toMatchObject([{ id }]);
    expect((await write({ ...triage, revision: 1, state: "closed" })).status).toBe(200);
    await rows(
      "insert into player_messages(user_id,feedback_id,from_admin,body) values ($1,$2,true,'Can you try again?')",
      [playerId, id],
    );
    const reply = () =>
      app.request("/v1/feedback/replies", {
        method: "POST",
        headers: headers(signSession(playerId)),
        body: JSON.stringify({ threadId: id, body: "Still happening" }),
      });
    await rows("insert into feedback(user_id,body) select $1,'More' from generate_series(1,101)", [
      playerId,
    ]);
    for (const [user, count] of [
      [playerId, 1],
      [otherId, 0],
    ] as const) {
      const res = await app.request(`/v1/feedback/mine?thread=${id}`, {
        headers: headers(signSession(user)),
      });
      expect(((await res.json()) as { threads: unknown[] }).threads).toHaveLength(count);
    }
    await rows("delete from feedback where body='More'");
    expect((await reply()).status).toBe(201);
    const [a] = (await read<QueuePage>()).items;
    expect(a).toMatchObject({ id, revision: 3, state: "open", reviewAt: null, owner: "Josh" });
    expect((await reply()).status).toBe(201);
    expect((await read<QueuePage>()).items[0]?.waitingSince).toBe(a?.waitingSince);
    expect((await read<DeskThread>(`/thread/${id}`)).item.adminNote).toBe("private");
    const res = await app.request("/v1/feedback/mine", { headers: headers(signSession(playerId)) });
    expect(await res.text()).not.toContain("private");
  });

  it("groups reports and PRs, holds other platforms, rechecks skips and withdraws a rollback", async () => {
    const a = await seed("same issue", playerId, "2025-01-01");
    const b = await seed("same twice", playerId, "2025-01-02");
    const c = await seed("other device", otherId, "2025-01-02");
    await rows("update feedback set platform=case when id=$1 then 'ios' else 'web' end", [c]);
    const fields = { title: "Date not changing", summary: "Board", urgent: true };
    const created = await write({ kind: "create", ...fields, ids: [a, b, c], follow: true });
    expect(created.status).toBe(200);
    const { id } = (await created.json()) as { id: string };
    const issue = () => read<IssueDetails>(`/issue/${id}`);
    expect((await issue()).issue).toMatchObject({ reports: 3, players: 2, revision: 0 });
    expect(
      (
        await write({
          kind: "task",
          id,
          revision: 0,
          intent: "fix",
          taskId: "task_int_sample",
          stage: "review",
          prs: [15, 16, 15],
        })
      ).status,
    ).toBe(200);
    expect((await issue()).tasks).toMatchObject([{ prs: [15, 16] }]);
    expect(
      (await write({ kind: "verify", id, revision: 1, platform: "web", proof: "Live build A" }))
        .status,
    ).toBe(200);
    const web = await issue();
    expect(web.recipients).toMatchObject([{ feedbackId: b }]);
    expect((await read<IssuePage>("?filter=followups")).items).toMatchObject([
      { id, followups: 1 },
    ]);
    expect(
      (await write({ kind: "edit", id, revision: 2, state: "released", ...fields })).status,
    ).toBe(409);
    const skip = {
      kind: "skip",
      feedbackId: b,
      releaseId: web.recipients[0]?.releaseId,
      revision: 0,
      reason: "Already notified",
    };
    expect((await write({ ...skip, kind: "defer", days: 1 })).status).toBe(200);
    expect((await issue()).recipients).toHaveLength(0);
    await rows(
      "update feedback_followups set deferred_until=now()-interval '1 minute' where release_id=$1",
      [skip.releaseId],
    );
    expect((await issue()).recipients).toHaveLength(1);
    expect((await write(skip)).status).toBe(200);
    expect((await write(skip)).status).toBe(409);
    expect((await issue()).recipients).toHaveLength(0);
    expect(
      (await write({ kind: "verify", id, revision: 2, platform: "ios", proof: "iOS build B" }))
        .status,
    ).toBe(200);
    const ios = await issue();
    expect(ios.recipients).toMatchObject([{ feedbackId: c }]);
    const releaseId = ios.recipients[0]?.releaseId;
    expect((await write({ kind: "rollback", id, revision: 3, releaseId })).status).toBe(200);
    expect((await write({ ...skip, feedbackId: c, releaseId })).status).toBe(409);
    expect((await issue()).recipients).toHaveLength(0);
  });

  it("requires manual reconciliation after an unknown start and refuses to clear an in-flight request", async () => {
    const { id } = (await (
      await write({
        kind: "create",
        title: "Reconcile",
        summary: "",
        urgent: false,
        ids: [],
        follow: false,
      })
    ).json()) as { id: string };
    const [b] = await rows<{ id: string }>(
      "insert into feedback_builds(issue_id,comment,dispatch_status) values ($1,'Check','pending') returning id",
      [id],
    );
    const action = { kind: "confirmAbsent", id, revision: 0, buildId: b?.id };
    expect((await write(action)).status).toBe(409);
    await rows("update feedback_builds set dispatch_status='unknown' where id=$1", [b?.id]);
    expect((await write(action)).status).toBe(200);
    expect(
      await rows("select dispatch_status,reconciled_by from feedback_builds where id=$1", [b?.id]),
    ).toMatchObject([{ dispatch_status: "rejected", reconciled_by: adminId }]);
    const [second] = await rows<{ id: string }>(
      "insert into feedback_builds(issue_id,comment,dispatch_status) values ($1,'Check','unknown') returning id",
      [id],
    );
    expect(
      (
        await write({
          kind: "task",
          id,
          revision: 1,
          buildId: second?.id,
          taskId: "task_int_local",
          intent: "fix",
          stage: "working",
          prs: [],
        })
      ).status,
    ).toBe(200);
    expect(
      await rows("select dispatch_status,task_ids from feedback_builds where id=$1", [second?.id]),
    ).toMatchObject([{ dispatch_status: "accepted", task_ids: ["task_int_local"] }]);
    expect((await read<IssueDetails>(`/issue/${id}`)).pendingBuilds).toEqual([]);
  });

  it("is for the real admin only", async () => {
    const player = signSession(playerId);
    const id = await seed("x", playerId, "2026-12-01T10:00:00Z");
    expect((await app.request("/v1/admin/feedback", { headers: headers(player) })).status).toBe(
      403,
    );
    expect((await patch(id, { status: "done" }, player)).status).toBe(403);
    expect((await app.request("/v1/admin/feedback", { headers: headers(null) })).status).toBe(401);
    // An admin impersonating a player still gets in.
    const impersonating = signSession(playerId, { impersonatorUserId: adminId });
    expect((await list("", impersonating)).items).toHaveLength(1);
    expect(await rows(`SELECT status FROM feedback`)).toEqual([{ status: "new" }]);
  });

  it("lists newest first with the sender, context and counts", async () => {
    await seed("older", otherId, "2026-12-01T10:00:00Z", "done");
    const newer = await seed("newer", playerId, "2026-12-02T10:00:00Z");
    const page = await list();
    expect(page.items.map((item) => item.body)).toEqual(["newer", "older"]);
    expect(page.items[0]).toMatchObject({
      id: newer,
      status: "new",
      adminNote: null,
      createdAt: "2026-12-02T10:00:00.000Z",
      user: { id: playerId, displayName: "Player", email: "player@example.com" },
      screen: "/",
      game: { id: gameId, title: "Wordle" },
      client: "highscore",
    });
    expect(page.counts).toEqual({ new: 1, planned: 0, done: 1, wont_do: 0 });
    expect(page.nextOffset).toBeNull();
  });

  it("filters by status and sorts by oldest, status and user", async () => {
    await seed("a", playerId, "2026-12-01T10:00:00Z", "done");
    await seed("b", otherId, "2026-12-02T10:00:00Z", "new");
    await seed("c", adminId, "2026-12-03T10:00:00Z", "planned");
    await seed("d", playerId, "2026-12-04T10:00:00Z", "wont_do");
    const bodies = async (query: string) => (await list(query)).items.map((item) => item.body);

    expect(await bodies("?status=planned")).toEqual(["c"]);
    expect(await bodies("?sort=oldest")).toEqual(["a", "b", "c", "d"]);
    expect(await bodies("?sort=status")).toEqual(["b", "c", "a", "d"]);
    // aaron, Josh, Player (case-folded); Player's two newest first.
    expect(await bodies("?sort=user")).toEqual(["b", "c", "d", "a"]);
    // Counts ignore the filter.
    expect((await list("?status=planned")).counts).toEqual({
      new: 1,
      planned: 1,
      done: 1,
      wont_do: 1,
    });
  });

  it("surfaces follow-ups across statuses and pages without treating triage as a reply", async () => {
    const old = await seed("follow-up", playerId, "2026-12-01T10:00:00Z", "done");
    const answered = await seed("answered", playerId, "2026-12-02T10:00:00Z");
    const planned = await seed("planned", playerId, "2026-12-03T10:00:00Z", "planned");
    await seed("new", playerId, "2026-12-04T10:00:00Z");
    await rows(
      `INSERT INTO player_messages (user_id, feedback_id, from_admin, body, created_at) VALUES
        ($1, $2, true, 'Fixed', '2026-12-02T10:00:00Z'),
        ($1, $2, false, 'One more thing', '2026-12-06T10:00:00Z'),
        ($1, $3, true, 'Thanks', '2026-12-05T10:00:00Z'),
        ($1, NULL, false, 'Unrelated', '2026-12-07T10:00:00Z')`,
      [playerId, old, answered],
    );
    await patch(planned, { adminNote: "Follow up later" });
    const all = await list("?sort=activity");
    expect(all.items.map((item) => item.body)).toEqual(["follow-up", "answered", "new", "planned"]);
    expect(all.needsReplyCount).toBe(2);
    const waiting = await list("?sort=activity&needsReply=1");
    expect(waiting.items.map((item) => item.body)).toEqual(["follow-up", "new"]);
    expect(waiting.items[0]?.status).toBe("done");
    const next = await list("?sort=activity&needsReply=1&offset=1");
    expect(next.items.map((item) => item.body)).toEqual(["new"]);
    expect(next.needsReplyCount).toBe(2);
    expect(next.counts).toEqual(all.counts);
    expect((await list("?sort=newest")).items[0]?.body).toBe("new");
  });

  it("rejects an unknown status, sort or offset", async () => {
    for (const query of ["?status=open", "?sort=random", "?offset=-1", "?offset=abc"]) {
      const res = await app.request(`/v1/admin/feedback${query}`, {
        headers: headers(signSession(adminId)),
      });
      expect(res.status).toBe(400);
    }
  });

  it("pages without repeating or dropping a row", async () => {
    const total = FEEDBACK_PAGE_SIZE + 3;
    await rows(
      `INSERT INTO feedback (user_id, body, created_at, updated_at)
       SELECT $1, 'n' || g, timestamptz '2026-12-01T00:00:00Z' + g * interval '1 minute',
              timestamptz '2026-12-01T00:00:00Z'
       FROM generate_series(1, $2::int) g`,
      [playerId, total],
    );
    const first = await list();
    expect(first.items).toHaveLength(FEEDBACK_PAGE_SIZE);
    expect(first.nextOffset).toBe(FEEDBACK_PAGE_SIZE);
    const second = await list(`?offset=${first.nextOffset}`);
    expect(second.items).toHaveLength(3);
    expect(second.nextOffset).toBeNull();
    const ids = new Set([...first.items, ...second.items].map((item) => item.id));
    expect(ids.size).toBe(total);
    expect(first.items[0]?.body).toBe(`n${total}`);
  });

  it("sets a status and a note, and clears the note", async () => {
    const id = await seed("fix the thing", playerId, "2026-12-01T10:00:00Z");
    const planned = await patch(id, { status: "planned", adminNote: "  after the SDK bump  " });
    expect(planned.status).toBe(200);
    const item = (await planned.json()) as AdminFeedbackItem;
    expect(item).toMatchObject({
      id,
      status: "planned",
      adminNote: "after the SDK bump",
      body: "fix the thing",
      user: { id: playerId },
    });
    expect(Date.parse(item.updatedAt)).toBeGreaterThan(Date.parse(item.createdAt));

    // A note-only change keeps the status; an empty note clears it.
    const cleared = (await (await patch(id, { adminNote: "" })).json()) as AdminFeedbackItem;
    expect(cleared).toMatchObject({ status: "planned", adminNote: null });
    const nulled = (await (await patch(id, { adminNote: null })).json()) as AdminFeedbackItem;
    expect(nulled.adminNote).toBeNull();
    // A status-only change keeps the note.
    await patch(id, { adminNote: "keep me" });
    const done = (await (await patch(id, { status: "done" })).json()) as AdminFeedbackItem;
    expect(done).toMatchObject({ status: "done", adminNote: "keep me" });
  });

  it("rejects bad triage input and unknown rows", async () => {
    const id = await seed("x", playerId, "2026-12-01T10:00:00Z");
    expect((await patch(id, {})).status).toBe(400);
    expect((await patch(id, { status: "archived" })).status).toBe(400);
    expect((await patch(id, { adminNote: "n".repeat(2001) })).status).toBe(400);
    expect((await patch("not-a-uuid", { status: "done" })).status).toBe(404);
    expect((await patch("00000000-0000-4000-8000-00000000dead", { status: "done" })).status).toBe(
      404,
    );
    expect(await rows(`SELECT status, admin_note FROM feedback`)).toEqual([
      { status: "new", admin_note: null },
    ]);
  });
});
