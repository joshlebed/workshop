// The `route` field of the request log, through the real `buildApp()`: the order
// its nested guards are mounted in decides which pattern a naive lookup returns,
// and a Hono upgrade can change what it reports. Admin request rollups and the
// digest's refused-request counts group on this field.

import { beforeAll, describe, expect, it, vi } from "vitest";

// Every request here is answered before it needs data. Rate limits fail open.
vi.mock("../db/client.js", () => ({
  getDb: () => {
    throw new Error("no database in this test");
  },
}));

import { buildApp } from "../app.js";
import { toRefusedCounts } from "../jobs/digestLogCounts.js";
import { resetConfigForTesting } from "../lib/config.js";
import { signSession } from "../lib/session.js";

describe("route in the request log", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const token = "MarkerTok3n";

  beforeAll(() => {
    process.env.STAGE = "local";
    process.env.DATABASE_URL = "postgres://test";
    process.env.SESSION_SECRET = "x".repeat(32);
    process.env.LOG_LEVEL = "info";
    resetConfigForTesting();
  });

  async function logged(method: string, path: string, signedIn: boolean) {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    };
    const logSpy = vi.spyOn(console, "log").mockImplementation(capture);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(capture);
    try {
      const app = buildApp();
      app.get("/v1/games/:id/__boom", () => {
        throw new Error("kaboom");
      });
      await app.request(path, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(signedIn ? { Authorization: `Bearer ${signSession(id)}` } : {}),
        },
        ...(method === "GET" ? {} : { body: "{}" }),
      });
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }
    const line = lines.find((l) => l.includes('"kind":"request"'));
    if (!line) throw new Error("no request line logged");
    const { status, route } = JSON.parse(line) as { status: number; route: string };
    return { status, route, text: lines.join("\n") };
  }

  it.each([
    ["a root route", "GET", "/", false, 200, "/"],
    ["a nested handler", "PUT", `/v1/games/${id}/scores`, true, 400, "/v1/games/:id/scores"],
    [
      "a literal beside a param",
      "POST",
      "/v1/games/score-preview",
      true,
      400,
      "/v1/games/score-preview",
    ],
    ["a request auth refused", "GET", `/v1/lists/${id}`, false, 401, "/v1/lists/:id"],
    ["a handler that throws", "GET", `/v1/games/${id}/__boom`, true, 500, "/v1/games/:id/__boom"],
    ["an unmatched path", "GET", "/nope", false, 404, "/*"],
    ["an unmatched /v1 path", "GET", "/v1/lists/a/b/c/d", true, 404, "/v1/*"],
  ] as const)("names %s", async (_case, method, path, signedIn, status, route) => {
    expect(await logged(method, path, signedIn)).toMatchObject({ status, route });
  });

  it("feeds the digest's refused-request groups", async () => {
    const entries = [
      await logged("PUT", `/v1/games/${id}/scores`, true),
      await logged("POST", "/v1/games", true),
      await logged("GET", "/v1/challenge-links/not-a-valid-slug!", false),
    ];
    const rows = entries.map((e) => ({ status: String(e.status), rt: e.route, n: "1" }));
    expect(toRefusedCounts(rows)).toEqual([
      { label: "add game refused (400)", count: 1 },
      { label: "score post refused (400)", count: 1 },
      { label: "dead share or challenge link (404)", count: 1 },
    ]);
  });

  it("names a token route without the token", async () => {
    const joined = await logged("POST", `/v1/challenge-links/${token}/join`, false);
    expect(joined).toMatchObject({ status: 401, route: "/v1/challenge-links/:token/join" });
    const unmatched = await logged("GET", `/v1/challenge-links/${token}/nope`, false);
    expect(joined.text + unmatched.text).not.toContain(token);
  });
});
