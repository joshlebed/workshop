import { Hono } from "hono";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "../lib/config.js";
import { getRequestClientContext } from "../lib/requestContext.js";
import { requestLog } from "./request-log.js";

vi.mock("../lib/userActivity.js", () => ({
  recordUserActivity: vi.fn(async () => {}),
}));
const { recordUserActivity } = await import("../lib/userActivity.js");

function buildAppForTest() {
  const app = new Hono();
  app.use("*", requestLog);
  app.get("/ping", (c) => c.json({ ok: true }));
  app.get("/whoami", (c) => {
    c.set("userId", "user-xyz");
    return c.json({ ok: true });
  });
  app.get("/boom", () => {
    throw new Error("kaboom");
  });
  app.get("/client", async (c) => {
    await Promise.resolve();
    return c.json(getRequestClientContext());
  });
  app.post("/v1/challenge-links/:token/join", (c) => c.json({ ok: true }));
  app.get("/v1/challenge-links/:token/boom", () => {
    throw new Error("kaboom");
  });
  app.onError((_e, c) => c.json({ error: "INTERNAL" }, 500));
  return app;
}

function lastInfoEntry(spy: ReturnType<typeof vi.spyOn>) {
  const lastCall = spy.mock.calls.at(-1);
  if (!lastCall) throw new Error("no console.log entries");
  const [line] = lastCall;
  return JSON.parse(String(line)) as Record<string, unknown>;
}

describe("requestLog middleware", () => {
  beforeAll(() => {
    process.env.STAGE = "local";
    process.env.DATABASE_URL = "postgres://test";
    process.env.SESSION_SECRET = "x".repeat(32);
    process.env.LOG_LEVEL = "info";
    resetConfigForTesting();
  });

  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    resetConfigForTesting();
  });

  it("emits a structured request line with method/path/status/duration", async () => {
    const res = await buildAppForTest().request("/ping");
    expect(res.status).toBe(200);
    const entry = lastInfoEntry(logSpy);
    expect(entry).toMatchObject({
      kind: "request",
      msg: "request",
      method: "GET",
      path: "/ping",
      status: 200,
      platform: "unknown",
      user_id: null,
    });
    expect(typeof entry.duration_ms).toBe("number");
    expect(typeof entry.request_id).toBe("string");
  });

  it("captures the userId set by downstream handlers", async () => {
    await buildAppForTest().request("/whoami");
    expect(lastInfoEntry(logSpy)).toMatchObject({ user_id: "user-xyz", path: "/whoami" });
  });

  it("records daily activity for signed-in requests, attributed to the client app", async () => {
    vi.mocked(recordUserActivity).mockClear();
    await buildAppForTest().request("/whoami", { headers: { "X-Workshop-Client": "highscore" } });
    expect(recordUserActivity).toHaveBeenCalledWith("user-xyz", {
      client: "highscore",
      platform: null,
      appVersion: null,
    });
    expect(lastInfoEntry(logSpy)).toMatchObject({ client: "highscore" });
  });

  it("does not record activity for anonymous or impersonated requests", async () => {
    vi.mocked(recordUserActivity).mockClear();
    const app = buildAppForTest();
    app.get("/as-someone", (c) => {
      c.set("userId", "target");
      c.set("impersonatorUserId", "admin");
      return c.json({ ok: true });
    });
    await app.request("/ping");
    expect(lastInfoEntry(logSpy)).not.toHaveProperty("impersonated");
    await app.request("/as-someone");
    expect(recordUserActivity).not.toHaveBeenCalled();
    expect(lastInfoEntry(logSpy)).toMatchObject({ user_id: "target", impersonated: true });
  });

  it("reads the explicit X-Workshop-Platform and version headers", async () => {
    await buildAppForTest().request("/ping", {
      headers: {
        "X-Workshop-Platform": "ios",
        "X-Workshop-App-Version": "0.3.0",
        "User-Agent": "anything",
      },
    });
    expect(lastInfoEntry(logSpy)).toMatchObject({
      platform: "ios",
      app_version: "0.3.0",
    });
  });

  const deviceHeaders = {
    "X-Workshop-Client": "highscore",
    "X-Workshop-Platform": "ios",
    "X-Workshop-App-Version": "1.3.2",
    "X-Workshop-Device-Model": "iPhone 17 Pro Max",
    "X-Workshop-Device-Model-Id": "iPhone18,2",
    "X-Workshop-OS-Version": "27.2.1",
  };

  it.each([
    ["iPhone 17 Pro Max", "iPhone18,2"],
    ["iPad Pro (12.9-inch) (5th generation)", "iPad13,8"],
    ["iPhone99,1", "iPhone99,1"],
  ])("logs %s with the app version and user", async (model, id) => {
    await buildAppForTest().request("/whoami", {
      headers: {
        ...deviceHeaders,
        "X-Workshop-Device-Model": model,
        "X-Workshop-Device-Model-Id": id,
      },
    });
    expect(lastInfoEntry(logSpy)).toMatchObject({
      user_id: "user-xyz",
      app_version: "1.3.2",
      device_model: model,
      device_model_id: id,
      os_version: "27.2.1",
    });
  });

  it.each([
    { "X-Workshop-Platform": "web" },
    { "X-Workshop-Client": "workshop" },
    {
      "X-Workshop-Device-Model": `iPhone ${"X".repeat(100)}`,
      "X-Workshop-Device-Model-Id": "private-id",
      "X-Workshop-OS-Version": "27.2 @everyone",
    },
  ])("ignores unexpected metadata without affecting the response (%o)", async (overrides) => {
    const res = await buildAppForTest().request("/ping", {
      headers: { ...deviceHeaders, ...overrides },
    });
    expect(res.status).toBe(200);
    const entry = lastInfoEntry(logSpy);
    for (const field of ["device_model", "device_model_id", "os_version"]) {
      expect(entry).not.toHaveProperty(field);
    }
  });

  it("falls back to user-agent detection when no platform header is set", async () => {
    await buildAppForTest().request("/ping", {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
    });
    expect(lastInfoEntry(logSpy)).toMatchObject({ platform: "web" });
  });

  it("logs even when the handler throws and onError builds the response", async () => {
    const res = await buildAppForTest().request("/boom");
    expect(res.status).toBe(500);
    expect(lastInfoEntry(logSpy)).toMatchObject({
      kind: "request",
      path: "/boom",
      status: 500,
    });
  });

  it("exposes the client headers to downstream handlers via the request context", async () => {
    const res = await buildAppForTest().request("/client", {
      headers: {
        "X-Workshop-Client": "highscore",
        "X-Workshop-Platform": "ios",
        "X-Workshop-App-Version": "1.4.0",
      },
    });
    expect(await res.json()).toEqual({ client: "highscore", platform: "ios", appVersion: "1.4.0" });
    expect(getRequestClientContext()).toBeNull();
  });

  describe("challenge-link tokens", () => {
    const token = "MarkerTok3n";

    function allLoggedText() {
      return logSpy.mock.calls.map((call: unknown[]) => call.join(" ")).join("\n");
    }

    it("logs the join path in its route shape, never the token", async () => {
      const res = await buildAppForTest().request(`/v1/challenge-links/${token}/join`, {
        method: "POST",
        headers: { Referer: `https://highscore.live/c/${token}?utm_source=x` },
      });
      expect(res.status).toBe(200);
      expect(lastInfoEntry(logSpy)).toMatchObject({
        path: "/v1/challenge-links/:token/join",
        status: 200,
        referer: "https://highscore.live/c/:token?utm_source=x",
      });
      expect(allLoggedText()).not.toContain(token);
    });

    it("redacts unmatched and failing token paths and the board referrer", async () => {
      const app = buildAppForTest();
      const notFound = await app.request(`/v1/challenge-links/${token}/nope`, {
        headers: { Referer: `https://highscore.live/games/g1?date=2026-12-15&challenge=${token}` },
      });
      expect(notFound.status).toBe(404);
      expect(lastInfoEntry(logSpy)).toMatchObject({
        path: "/v1/challenge-links/:token/nope",
        status: 404,
        referer: "https://highscore.live/games/g1?date=2026-12-15&challenge=:token",
      });
      const failed = await app.request(`/v1/challenge-links/${token}/boom`);
      expect(failed.status).toBe(500);
      expect(lastInfoEntry(logSpy)).toMatchObject({
        path: "/v1/challenge-links/:token/boom",
        status: 500,
      });
      expect(allLoggedText()).not.toContain(token);
    });

    it("redacts before truncating a long referrer", async () => {
      const long = `https://highscore.live/games/g1?${"p=1&".repeat(45)}challenge=${token}`;
      await buildAppForTest().request("/ping", { headers: { Referer: long } });
      const entry = lastInfoEntry(logSpy);
      expect(String(entry.referer)).toHaveLength(200);
      expect(allLoggedText()).not.toContain(token.slice(0, 4));
    });

    it("leaves other paths and referrers unchanged", async () => {
      await buildAppForTest().request("/ping", {
        headers: { Referer: "https://highscore.live/games/g1?date=2026-12-15" },
      });
      expect(lastInfoEntry(logSpy)).toMatchObject({
        path: "/ping",
        referer: "https://highscore.live/games/g1?date=2026-12-15",
      });
    });
  });
});
