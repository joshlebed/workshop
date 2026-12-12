// `POST /v1/client/crash-report`: public, log-only HighScore crash reports.
// The rate limiter's database is absent here (it fails open), so these tests
// are about the body rules and what reaches the log and the Discord ping.

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/client.js", () => ({
  getDb: () => {
    throw new Error("no database in this test");
  },
}));

import { crashReason } from "../../lib/clientCrashReports.js";
import { logger } from "../../lib/logger.js";
import { ALERT_LOG_MESSAGES } from "../../lib/logWatch.js";
import { runWithRequestClientContext } from "../../lib/requestContext.js";
import { clientRoutes } from "./client.js";

function post(body: unknown) {
  return clientRoutes.request("/crash-report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const fatal = {
  kind: "fatal",
  occurredAt: "2026-12-10T18:20:00.000Z",
  name: "TypeError",
  message: "undefined is not a function",
  stack: "at anonymous (address at index.bundle:1:2345)",
  osVersion: "17.5.1",
  runtimeVersion: "1.3.0",
  updateId: "0a1b2c",
  isEmbeddedLaunch: false,
};

afterEach(() => vi.restoreAllMocks());

describe("POST /v1/client/crash-report", () => {
  it("logs each report as one watched warn line, with no token needed", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const res = await post({
      reports: [fatal, { kind: "incomplete_launch", occurredAt: fatal.occurredAt, consecutive: 2 }],
    });
    expect(res.status).toBe(200);
    expect(warn).toHaveBeenCalledTimes(2);
    const [msg, fields] = warn.mock.calls[0] ?? [];
    expect(ALERT_LOG_MESSAGES.has(String(msg))).toBe(true);
    expect(fields).toMatchObject({
      crash_kind: "fatal",
      error_message: "undefined is not a function",
      os_version: "17.5.1",
      update_id: "0a1b2c",
      reason: "fatal · iOS 17.5.1",
    });
    expect(warn.mock.calls[1]?.[1]).toMatchObject({
      crash_kind: "incomplete_launch",
      consecutive: 2,
    });
  });

  it("cuts long text instead of refusing the report", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const res = await post({ reports: [{ ...fatal, message: "x".repeat(5000) }] });
    expect(res.status).toBe(200);
    expect(String(warn.mock.calls[0]?.[1]?.error_message)).toHaveLength(500);
  });

  it("drops an OS version that is not digits and dots, so the ping stays clean", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    await post({ reports: [{ ...fatal, osVersion: "17 @everyone" }] });
    expect(warn.mock.calls[0]?.[1]).toMatchObject({ os_version: null, reason: "fatal" });
  });

  it("refuses an unknown kind, an empty batch and an oversized batch", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => {});
    expect((await post({ reports: [{ ...fatal, kind: "boom" }] })).status).toBe(400);
    expect((await post({ reports: [] })).status).toBe(400);
    expect((await post({ reports: Array.from({ length: 6 }, () => fatal) })).status).toBe(400);
  });
});

describe("crashReason", () => {
  it("names the kind, the OS and the app version from the request headers", () => {
    expect(crashReason("fatal", "17.5.1", "1.3.0")).toBe("fatal · iOS 17.5.1 · app 1.3.0");
    expect(crashReason("render", null, null)).toBe("render");
  });

  it("reads the app version from the request context", () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    return runWithRequestClientContext(
      { client: "highscore", platform: "ios", appVersion: "1.3.0" },
      async () => {
        await post({ reports: [fatal] });
        expect(warn.mock.calls[0]?.[1]).toMatchObject({
          reason: "fatal · iOS 17.5.1 · app 1.3.0",
          client: "highscore",
          app_version: "1.3.0",
        });
      },
    );
  });
});
