// A signed-in request's first query is the session check, which retries a
// failed connection. A route that answers without a session has no such check,
// so its own first query must be inside `withDbRetry`, or one dropped
// connection is a slow 500 (src/db/retry.ts). This walks every GET route in
// the app, keeps the ones that answer with no bearer token, and looks at where
// each one's first query ran. Public writes are not covered here.

import { AsyncLocalStorage } from "node:async_hooks";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "./lib/config.js";
import { createTestDb, type TestDb } from "./test/createTestDb.js";

const { retry, seen } = vi.hoisted(() => ({
  retry: { scope: undefined as AsyncLocalStorage<true> | undefined },
  seen: { queries: [] as { wrapped: boolean }[] },
}));
retry.scope = new AsyncLocalStorage<true>();

let testDb: TestDb;

/** The test database, noting for each statement whether `withDbRetry` started it. */
vi.mock("./db/client.js", () => ({
  getDb: () =>
    new Proxy(testDb.db, {
      get(db, name) {
        const value = Reflect.get(db, name);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          seen.queries.push({ wrapped: retry.scope?.getStore() === true });
          return Reflect.apply(value, db, args);
        };
      },
    }),
}));
vi.mock("./db/retry.js", async (original) => {
  const real = await original<typeof import("./db/retry.js")>();
  const withDbRetry: typeof real.withDbRetry = (fn, options) =>
    real.withDbRetry(() => (retry.scope ? retry.scope.run(true, fn) : fn()), options);
  return { ...real, withDbRetry };
});
// The limiter's counter is its own query and a failure there is let through,
// so it neither warms the connection nor breaks the route.
vi.mock("./middleware/rate-limit.js", async (original) => ({
  ...(await original<typeof import("./middleware/rate-limit.js")>()),
  rateLimit: () => (_c: unknown, next: () => Promise<void>) => next(),
}));
vi.mock("./lib/images.js", async (original) => ({
  ...(await original<typeof import("./lib/images.js")>()),
  readAvatar: async () => null,
  readImage: async () => null,
}));

import { buildApp } from "./app.js";

/** A value each route accepts, so the request gets as far as its first query. */
const PARAMS: Record<string, string> = { slug: "Abcd1234", token: "Abcd1234", index: "0" };
const UUID = "11111111-1111-4111-8111-111111111111";
const QUERY: Record<string, string> = {
  "/v1/client/release": "?client=highscore&platform=ios",
};

/** Public GET routes that never query. A new one goes here only if that is true of it. */
const NO_QUERY = ["/", "/health", "/v1/images/:kind/:owner/:file"];

/** A probe: it has to report a failed connection, not ride it out. */
const MAY_FAIL = ["/health/db"];

/** Where the first query of each public GET route ran: in a retry, bare, or nowhere. */
async function firstQueries(app: Hono): Promise<Record<string, "wrapped" | "bare" | "none">> {
  const result: Record<string, "wrapped" | "bare" | "none"> = {};
  const paths = app.routes
    .filter((route) => route.method === "GET" && !route.path.includes("*"))
    .map((route) => route.path);
  for (const path of new Set(paths)) {
    seen.queries.length = 0;
    const url = path.replace(/:(\w+)(?:\{[^}]*\})?/g, (_, name) => PARAMS[name] ?? UUID);
    const response = await app.request(url + (QUERY[path] ?? ""));
    if (response.status === 401) continue;
    const [first] = seen.queries;
    result[path] = first ? (first.wrapped ? "wrapped" : "bare") : "none";
  }
  return result;
}

describe("public reads retry a failed database connection", () => {
  beforeAll(async () => {
    Object.assign(process.env, {
      STAGE: "local",
      DATABASE_URL: "postgres://localhost/unused",
      SESSION_SECRET: "a".repeat(32),
      AWS_REGION: "us-east-1",
      LOG_LEVEL: "error",
    });
    resetConfigForTesting();
    testDb = await createTestDb();
  }, 60_000);
  afterAll(() => testDb?.close());

  it("wraps the first query of every GET route that needs no session", async () => {
    const found = await firstQueries(buildApp());
    const named = (kind: string) => Object.keys(found).filter((path) => found[path] === kind);
    expect(named("bare"), "wrap the first query in withDbRetry").toEqual(MAY_FAIL);
    expect(
      named("none").sort(),
      "a listed route never queries; otherwise add a value to PARAMS or QUERY that reaches the query",
    ).toEqual([...NO_QUERY].sort());
    expect(named("wrapped").length).toBeGreaterThan(5);
  });

  it("reports a bare first query", async () => {
    const { getDb } = await import("./db/client.js");
    const { withDbRetry } = await import("./db/retry.js");
    const app = new Hono()
      .get("/bare/:id", async (c) => c.json(await getDb().execute("select 1")))
      .get("/wrapped/:id", async (c) =>
        c.json(await withDbRetry(() => getDb().execute("select 1"))),
      )
      .get("/private", (c) => c.json({}, 401));
    expect(await firstQueries(app)).toEqual({ "/bare/:id": "bare", "/wrapped/:id": "wrapped" });
  });
});
