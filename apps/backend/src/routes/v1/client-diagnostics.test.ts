// `POST /v1/client/diagnostics`: public, counter-only. The rate limiter's
// database is absent here (it fails open), so these tests pin the body rules
// and that only fixed fields reach the log.

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/client.js", () => ({
  getDb: () => {
    throw new Error("no database in this test");
  },
}));

import { logger } from "../../lib/logger.js";
import { clientRoutes } from "./client.js";

function post(body: unknown, contentType = "text/plain") {
  return clientRoutes.request("/diagnostics", {
    method: "POST",
    headers: { "Content-Type": contentType, Authorization: "Bearer synthetic-token" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const report = {
  client: "highscore",
  platform: "ios",
  appVersion: "1.4.0",
  counts: { stale_request: 3, invalid_response: 1, repaired_response: 2 },
};

afterEach(() => vi.restoreAllMocks());

describe("POST /v1/client/diagnostics", () => {
  it("logs one line of counters and fixed identity, with no token needed", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    const res = await post(report);
    expect(res.status).toBe(200);
    expect(info).toHaveBeenCalledOnce();
    expect(info.mock.calls[0]).toEqual([
      "client diagnostics",
      {
        kind: "client_diagnostics",
        client: "highscore",
        platform: "ios",
        app_version: "1.4.0",
        stale_request: 3,
        invalid_response: 1,
        repaired_response: 2,
      },
    ]);
  });

  it("accepts a JSON content type and fills a missing kind with zero", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    const res = await post(
      { ...report, client: null, counts: { invalid_response: 2 } },
      "application/json",
    );
    expect(res.status).toBe(200);
    expect(info.mock.calls[0]?.[1]).toMatchObject({
      client: null,
      stale_request: 0,
      invalid_response: 2,
      repaired_response: 0,
    });
  });

  it.each([
    ["missing", undefined],
    ["a number", 140],
    ["unknown", "unknown"],
  ])("logs a null app version when it is %s", async (_label, appVersion) => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    expect((await post({ ...report, appVersion })).status).toBe(200);
    expect(info.mock.calls[0]?.[1]).toMatchObject({ app_version: null });
  });

  it("logs nothing it did not validate: extra fields, unknown kinds, a dirty version", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    const res = await post({
      ...report,
      appVersion: "1.4.0 @everyone https://evil.test",
      userId: "u_123",
      url: "https://example.test/v1/me?token=secret",
      counts: { stale_request: 1, future_kind: 9, "x-token": 5 },
    });
    expect(res.status).toBe(200);
    const fields = info.mock.calls[0]?.[1] ?? {};
    expect(Object.keys(fields).sort()).toEqual(
      [
        "app_version",
        "client",
        "invalid_response",
        "kind",
        "platform",
        "repaired_response",
        "stale_request",
      ].sort(),
    );
    expect(fields).toMatchObject({ app_version: null, stale_request: 1, invalid_response: 0 });
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/evil|u_123|secret|token|future_kind/);
  });

  it.each([
    ["malformed JSON", "{not json"],
    ["an empty body", ""],
    ["an unknown client", { ...report, client: "other" }],
    ["an unknown platform", { ...report, platform: "<script>" }],
    ["no counts", { ...report, counts: {} }],
    ["all-zero counts", { ...report, counts: { stale_request: 0 } }],
    ["a negative count", { ...report, counts: { stale_request: -1 } }],
    ["a fractional count", { ...report, counts: { stale_request: 1.5 } }],
    ["a count over the cap", { ...report, counts: { stale_request: 1001 } }],
    ["a string count", { ...report, counts: { stale_request: "3" } }],
  ])("refuses %s without logging", async (_label, body) => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    expect((await post(body)).status).toBe(400);
    expect(info).not.toHaveBeenCalled();
  });
});
