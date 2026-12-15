import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp, isAllowedOrigin } from "./app.js";
import { resetConfigForTesting } from "./lib/config.js";

function setEnv() {
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://localhost/unused";
  process.env.SESSION_SECRET = "a".repeat(32);
  process.env.AWS_REGION = "us-east-1";
  process.env.LOG_LEVEL = "error";
  resetConfigForTesting();
}

describe("isAllowedOrigin", () => {
  it("allows the production web origin", () => {
    expect(isAllowedOrigin("https://workshop-a2v.pages.dev")).toBe(true);
  });

  it("allows Cloudflare Pages branch previews", () => {
    expect(isAllowedOrigin("https://feature-x.workshop-a2v.pages.dev")).toBe(true);
    expect(isAllowedOrigin("https://abc123.workshop-a2v.pages.dev")).toBe(true);
  });

  it("allows the HighScore production web origin", () => {
    expect(isAllowedOrigin("https://highscore.live")).toBe(true);
  });

  it("allows HighScore Cloudflare Pages previews with or without a project suffix", () => {
    expect(isAllowedOrigin("https://highscore.pages.dev")).toBe(true);
    expect(isAllowedOrigin("https://highscore-a2v.pages.dev")).toBe(true);
    expect(isAllowedOrigin("https://feature-x.highscore.pages.dev")).toBe(true);
    expect(isAllowedOrigin("https://feature-x.highscore-a2v.pages.dev")).toBe(true);
  });

  it("rejects HighScore lookalike origins", () => {
    expect(isAllowedOrigin("http://highscore.live")).toBe(false);
    expect(isAllowedOrigin("https://highscore.live.evil.com")).toBe(false);
    expect(isAllowedOrigin("https://evil-highscore.pages.dev")).toBe(false);
    expect(isAllowedOrigin("https://highscore.pages.dev.evil.com")).toBe(false);
    expect(isAllowedOrigin("https://x.highscore.live")).toBe(false);
  });

  it("allows localhost dev origins", () => {
    expect(isAllowedOrigin("http://localhost:8082")).toBe(true);
    expect(isAllowedOrigin("http://localhost:8787")).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:8082")).toBe(true);
    // HighScore's Expo web dev server.
    expect(isAllowedOrigin("http://localhost:8083")).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:8083")).toBe(true);
  });

  it("rejects arbitrary attacker origins", () => {
    expect(isAllowedOrigin("https://evil.example.com")).toBe(false);
    expect(isAllowedOrigin("https://workshop-a2v.pages.dev.evil.com")).toBe(false);
    expect(isAllowedOrigin("http://workshop-a2v.pages.dev")).toBe(false);
    expect(isAllowedOrigin("https://workshop-a2vXpages.dev")).toBe(false);
  });

  it("rejects subdomain-injection lookalikes", () => {
    expect(isAllowedOrigin("https://x.workshop-a2v.pages.dev.evil.com")).toBe(false);
    expect(isAllowedOrigin("https://workshop-a2v.pages.dev@evil.com")).toBe(false);
  });
});

describe("CORS middleware", () => {
  beforeEach(setEnv);

  it("echoes an allowed origin on preflight", async () => {
    const app = buildApp();
    const res = await app.request("/v1/lists", {
      method: "OPTIONS",
      headers: {
        Origin: "https://workshop-a2v.pages.dev",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "X-Workshop-Session-Version, X-Workshop-Client",
      },
    });
    expect(res.headers.get("access-control-allow-origin")).toBe("https://workshop-a2v.pages.dev");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    expect(res.headers.get("access-control-allow-headers")).toContain("X-Workshop-Session-Version");
    expect(res.headers.get("access-control-allow-headers")).toContain("X-Workshop-Client");
  });

  it("does not echo a disallowed origin on preflight", async () => {
    const app = buildApp();
    const res = await app.request("/v1/lists", {
      method: "OPTIONS",
      headers: {
        Origin: "https://evil.example.com",
        "Access-Control-Request-Method": "GET",
      },
    });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("does not reflect an arbitrary origin on a real request", async () => {
    const app = buildApp();
    const res = await app.request("/", {
      method: "GET",
      headers: { Origin: "https://evil.example.com" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("global onError handler", () => {
  beforeEach(setEnv);

  it("returns a generic 500 with the request_id and no internal details", async () => {
    const app = buildApp();
    app.get("/__boom", () => {
      throw new Error('relation "secret_table" does not exist at SELECT foo FROM bar');
    });
    const res = await app.request("/__boom", { method: "GET" });
    expect(res.status).toBe(500);
    const body = (await res.json()) as {
      code: string;
      error: string;
      details?: { requestId?: string };
    };
    expect(body.code).toBe("INTERNAL");
    expect(body.error).toBe("internal server error");
    expect(body.error).not.toContain("secret_table");
    expect(body.error).not.toContain("SELECT");
    expect(body.details?.requestId).toBeTypeOf("string");
    expect(body.details?.requestId?.length).toBeGreaterThan(0);
  });
});

describe("challenge-link tokens in logs", () => {
  beforeEach(setEnv);

  it("keeps the token out of the debug, request and error lines", async () => {
    process.env.LOG_LEVEL = "debug";
    resetConfigForTesting();
    const token = "MarkerTok3n";
    const lines: string[] = [];
    const capture = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    };
    const logSpy = vi.spyOn(console, "log").mockImplementation(capture);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(capture);
    try {
      const app = buildApp();
      app.get("/__boom/v1/challenge-links/:token", () => {
        throw new Error("kaboom");
      });
      const res = await app.request(`/__boom/v1/challenge-links/${token}?src=landing`, {
        headers: { Referer: `https://highscore.live/c/${token}` },
      });
      expect(res.status).toBe(500);
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
    const text = lines.join("\n");
    expect(text).toContain("<-- GET /__boom/v1/challenge-links/:token?src=landing");
    expect(text).toContain('"msg":"unhandled error"');
    expect(text).toContain('"path":"/__boom/v1/challenge-links/:token"');
    expect(text).toContain('"referer":"https://highscore.live/c/:token"');
    expect(text).not.toContain(token);
  });
});

describe("anonymous /v1 routes", () => {
  beforeEach(setEnv);

  // Regression: a router mounted at `/v1` with `use("*", requireAuth)` gates
  // every anonymous route registered after it. Crawler-facing routes must
  // reach their own handler (here: slug validation → 404), never a 401.
  it.each([
    "/v1/game-share/not-a-valid-slug!",
    "/v1/challenge-links/not-a-valid-slug!",
    "/v1/game-icons/not-a-uuid",
    "/v1/lists/by-slug/not-a-valid-slug!/preview",
    "/v1/friends/requests/not-a-valid-slug!",
    // Invalid query → 400 before any DB touch; the point is "not 401".
    "/v1/client/release?client=nope&platform=ios",
  ])("does not demand a bearer token for GET %s", async (path) => {
    const res = await buildApp().request(path, { method: "GET" });
    expect(res.status).not.toBe(401);
  });
});
