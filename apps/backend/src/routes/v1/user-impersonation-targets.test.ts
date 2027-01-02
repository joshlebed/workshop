import type { ImpersonationTargetsResponse } from "@workshop/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "../../lib/config.js";
import { authHeaders } from "../../test/authHeaders.js";
import { createTestDb, type TestDb } from "../../test/createTestDb.js";

let testDb: TestDb;

vi.mock("../../db/client.js", () => ({
  getDb: () => testDb.db,
}));

import { userRoutes } from "./users.js";

const adminId = "00000000-0000-4000-8000-000000000501";
const betaId = "00000000-0000-4000-8000-000000000502";
const alphaId = "00000000-0000-4000-8000-000000000503";
const noEmailId = "00000000-0000-4000-8000-000000000504";

describe("GET /v1/users/impersonation-targets", () => {
  beforeAll(async () => {
    process.env.STAGE = "local";
    process.env.DATABASE_URL = "postgres://test";
    process.env.SESSION_SECRET = "x".repeat(32);
    resetConfigForTesting();

    testDb = await createTestDb();

    await testDb.rows(
      `INSERT INTO users (id, email, display_name) VALUES
       ($1, 'joshlebed@gmail.com', 'Josh'),
       ($2, 'beta@example.com', 'Beta'),
       ($3, 'alpha@example.com', 'Alpha'),
       ($4, NULL, 'No Email')`,
      [adminId, betaId, alphaId, noEmailId],
    );
  }, 60_000);

  afterAll(() => testDb?.close());

  it("returns email-bearing targets sorted by email for admins", async () => {
    const res = await userRoutes.request("/impersonation-targets", {
      headers: authHeaders(adminId),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as ImpersonationTargetsResponse;
    expect(body.users).toEqual([
      { id: alphaId, email: "alpha@example.com", displayName: "Alpha" },
      { id: betaId, email: "beta@example.com", displayName: "Beta" },
    ]);
  });

  it("rejects non-admin users", async () => {
    const res = await userRoutes.request("/impersonation-targets", {
      headers: authHeaders(betaId),
    });

    expect(res.status).toBe(403);
  });
});
