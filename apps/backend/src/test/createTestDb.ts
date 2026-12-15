// A migrated in-memory Postgres (PGlite) for one test file. Pair it with the
// file's own `getDb` mock and an `afterAll` close:
//
//   let testDb: TestDb;
//   vi.mock("../../db/client.js", () => ({ getDb: () => testDb.db }));
//   beforeAll(async () => { testDb = await createTestDb(); }, 60_000);
//   afterAll(() => testDb?.close());
//
// Every call builds a fresh database from the real `drizzle/` migrations, so
// files never share rows and parallel files can insert the same ids. Route
// mocks, env and session overrides stay in the test file.

import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

type TestDatabase = PgliteDatabase & { $client: PGlite };

export interface TestDb {
  /** Drizzle over the PGlite client; what the file's `getDb` mock returns. */
  db: TestDatabase;
  /** The raw PGlite client, for SQL the test wants to write by hand. */
  client: PGlite;
  /** Runs one SQL statement and returns its rows. */
  rows<T = Record<string, unknown>>(query: string, params?: unknown[]): Promise<T[]>;
  /** Closes the client. Safe to call twice. */
  close(): Promise<void>;
}

export interface CreateTestDbOptions {
  /** Relative to the backend package (test-setup pins the cwd there). */
  migrationsFolder?: string;
}

const openClients = new Set<PGlite>();

/** How many fixture databases this process has open. */
export function openTestDbCount(): number {
  return openClients.size;
}

async function closeClient(client: PGlite): Promise<void> {
  openClients.delete(client);
  if (!client.closed) await client.close();
}

export async function createTestDb(options: CreateTestDbOptions = {}): Promise<TestDb> {
  const client = new PGlite();
  openClients.add(client);
  const db = drizzle(client);
  try {
    await migrate(db, { migrationsFolder: options.migrationsFolder ?? "./drizzle" });
  } catch (error) {
    // A failed setup must not leave a database open behind the thrown error.
    await closeClient(client);
    throw error;
  }
  return {
    db,
    client,
    rows: async <T = Record<string, unknown>>(query: string, params: unknown[] = []) =>
      (await client.query<T>(query, params)).rows,
    close: () => closeClient(client),
  };
}
