import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "./config.js";
import {
  buildLogAlertMessage,
  flushLogAlerts,
  installLogAlerts,
  resetLogAlertsForTesting,
} from "./logAlerts.js";
import { logger, setLogObserver } from "./logger.js";

const ORIGINAL_ENV = { ...process.env };
const posts: { url: string; content: string }[] = [];

beforeEach(() => {
  resetConfigForTesting();
  resetLogAlertsForTesting();
  posts.length = 0;
  process.env.STAGE = "local";
  process.env.DATABASE_URL = "postgres://test";
  process.env.SESSION_SECRET = "x".repeat(48);
  process.env.DISCORD_NOTIFY_WEBHOOK_URL = "https://discord.example/admin";
  process.env.DISCORD_HIGHSCORE_ALERTS_WEBHOOK_URL = "https://discord.example/alerts";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { body: string }) => {
      posts.push({ url, content: (JSON.parse(init.body) as { content: string }).content });
      return new Response(null, { status: 204 });
    }),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  installLogAlerts();
});

afterEach(() => {
  setLogObserver(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.env = { ...ORIGINAL_ENV };
});

describe("log alerts", () => {
  it("pings alerts for a watched message, once the invocation flushes", async () => {
    logger.error("nudge push failed", { error: new Error("socket hang up") });
    expect(posts).toEqual([]);
    await flushLogAlerts();
    expect(posts).toHaveLength(1);
    expect(posts[0]?.url).toBe("https://discord.example/alerts");
    expect(posts[0]?.content).toContain("🚨 **nudge push failed** (error logged)");
    expect(posts[0]?.content).toContain("> socket hang up");
  });

  it("ignores messages nobody asked to hear about", async () => {
    logger.warn("db connection retry", { attempt: 1 });
    logger.info("nudge push failed");
    await flushLogAlerts();
    expect(posts).toEqual([]);
  });

  it("pings a repeating failure once", async () => {
    for (let i = 0; i < 20; i++) logger.warn("openai non-2xx", { status: 500 });
    await flushLogAlerts();
    logger.warn("openai non-2xx", { status: 500 });
    await flushLogAlerts();
    expect(posts).toHaveLength(1);
    expect(posts[0]?.content).toContain("> status 500");
  });

  it("shows error text as one line that cannot mention anyone", () => {
    const message = buildLogAlertMessage({
      level: "warn",
      msg: "tmdb search failed",
      detail: "bad @\u200beveryone",
    });
    expect(message.split("\n")).toEqual([
      "⚠️ **tmdb search failed** (warn logged)",
      "> bad @\u200beveryone",
      "`./scripts/logs.sh --since 30m --filter '\"tmdb search failed\"'`",
    ]);
  });
});
