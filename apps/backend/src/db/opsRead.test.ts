import { afterEach, expect, it, vi } from "vitest";
import { resetConfigForTesting } from "../lib/config.js";
import { opsRead } from "./opsRead.js";

const { transaction } = vi.hoisted(() => ({ transaction: vi.fn() }));
vi.mock("./client.js", () => ({ getDb: () => ({ transaction }) }));

afterEach(() => {
  vi.unstubAllEnvs();
  resetConfigForTesting();
  transaction.mockClear();
});

const pool = "aws-0-us-east-1.pooler.supabase.com";
const reader = "workshop_readonly.project";

it.each([
  undefined,
  "malformed",
  `postgres://workshop_app.project@${pool}:6543/workshop`,
  `postgres://workshop_app.project@${pool}:5432/workshop`,
  `postgres://${reader}@${pool}:6543/workshop`,
  `postgres://${reader}@${pool}:5432/workshop?user=workshop_app`,
])("rejects an unsafe ops connection before starting a transaction (%s)", (url) => {
  vi.stubEnv("DATABASE_URL", url);
  expect(() => opsRead(vi.fn())).toThrow("scripts/db-url.sh readonly");
  expect(transaction).not.toHaveBeenCalled();
});

it.each([
  `postgresql://${reader}@${pool}:5432/workshop`,
  "postgres://dev@localhost:5432/workshop",
  "postgres://dev@127.0.0.1:5433/workshop",
])("scopes read-only mode to the transaction (%s)", async (url) => {
  vi.stubEnv("DATABASE_URL", url);
  const read = vi.fn();
  await opsRead(read);
  expect(transaction).toHaveBeenCalledWith(read, { accessMode: "read only" });
});
