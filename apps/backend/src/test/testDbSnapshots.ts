// Vitest global setup. Gives `createTestDb` one temporary directory to share
// its migrated snapshot through, and deletes it when the run ends. A snapshot
// therefore never outlives the run (and PGlite version) that built it.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    testDbSnapshotDir: string;
  }
}

export default function setup(project: TestProject) {
  const dir = mkdtempSync(join(tmpdir(), "workshop-test-db-"));
  project.provide("testDbSnapshotDir", dir);
  return () => rmSync(dir, { recursive: true, force: true });
}
