// A migrated in-memory Postgres (PGlite) for one test file. Pair it with the
// file's own `getDb` mock and an `afterAll` close:
//
//   let testDb: TestDb;
//   vi.mock("../../db/client.js", () => ({ getDb: () => testDb.db }));
//   beforeAll(async () => { testDb = await createTestDb(); }, 60_000);
//   afterAll(() => testDb?.close());
//
// Every call returns its own database with the real `drizzle/` migrations
// applied, so files never share rows and parallel files can insert the same
// ids. Route mocks, env and session overrides stay in the test file.
//
// Replaying every migration takes about a second, so the first call in a test
// run saves the migrated data directory and later calls load that copy. The
// copy is named after a hash of everything in `drizzle/` and is deleted with
// the run (testDbSnapshots.ts). A test about the migrations themselves passes
// `migrationsFolder`, which always replays them.

import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readdirSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { inject } from "vitest";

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
  /**
   * Replay the migrations in this folder instead of loading the snapshot.
   * Relative to the backend package (test-setup pins the cwd there).
   */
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

const MIGRATIONS = "./drizzle";

/** Names a snapshot after the path and content of every file in the folder. */
export function snapshotPath(migrationsFolder = MIGRATIONS): string {
  const hash = createHash("sha256");
  const files = readdirSync(migrationsFolder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  for (const file of files) {
    const content = readFileSync(file);
    hash.update(`${file}\0${content.length}\0`).update(content);
  }
  return join(inject("testDbSnapshotDir"), `${hash.digest("hex")}.tar`);
}

/** True for the one caller that gets to write this snapshot. */
function claim(path: string): boolean {
  try {
    closeSync(openSync(`${path}.claim`, "wx"));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

async function saveSnapshot(client: PGlite, path: string): Promise<void> {
  const dump = await client.dumpDataDir("none");
  await writeFile(`${path}.partial`, Buffer.from(await dump.arrayBuffer()));
  // Skip it if a migration was edited while this database was being built.
  // Renaming last means readers only ever see a complete file.
  if (snapshotPath() === path) await rename(`${path}.partial`, path);
}

export async function createTestDb(options: CreateTestDbOptions = {}): Promise<TestDb> {
  const snapshot = options.migrationsFolder === undefined ? snapshotPath() : null;
  const loaded = snapshot !== null && existsSync(snapshot);
  const client = new PGlite(loaded ? { loadDataDir: new Blob([readFileSync(snapshot)]) } : {});
  openClients.add(client);
  const db = drizzle(client);
  try {
    if (loaded) {
      await client.waitReady;
    } else {
      await migrate(db, { migrationsFolder: options.migrationsFolder ?? MIGRATIONS });
      // Callers that arrive meanwhile just migrate; waiting would be slower.
      if (snapshot !== null && claim(snapshot)) await saveSnapshot(client, snapshot);
    }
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
