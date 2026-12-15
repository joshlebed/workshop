/**
 * Seed dev data — `pnpm --filter @workshop/backend run db:seed`. The fixtures
 * and the resume rules live in src/lib/devSeed.ts.
 *
 * Seeds the configured dev identity (DEV_AUTH_EMAIL, default the historical
 * owner account; the synthetic sandbox profile sets a synthetic non-admin
 * one), so the seed, automatic sign-in and both apps' dev buttons agree.
 * Safe to re-run: it finishes whatever an interrupted run left and writes
 * nothing when the identity owns lists of its own.
 *
 * SEED_FAIL_AFTER_LISTS=<n> stops after n newly written lists (to test resume).
 */

import { getDb } from "../src/db/client.js";
import { getConfig } from "../src/lib/config.js";
import { SeedInterrupted, seedDevData } from "../src/lib/devSeed.js";

async function main() {
  const cfg = getConfig();
  if (!cfg.isLocal) {
    console.log(`[seed] refusing to run: STAGE=${cfg.stage} (must be 'local')`);
    return;
  }
  const failAfter = Number(process.env.SEED_FAIL_AFTER_LISTS ?? "");
  const identity = { email: cfg.devAuthEmail, displayName: cfg.devAuthDisplayName };
  const result = await seedDevData(getDb(), identity, {
    failAfterLists: Number.isInteger(failAfter) && failAfter > 0 ? failAfter : undefined,
  });
  if (result.status === "skipped") {
    console.log(`[seed] ${identity.email} owns lists of its own — skipping`);
  } else if (result.insertedLists.length === 0) {
    console.log(`[seed] ${identity.email} is fully seeded — nothing to add`);
  } else {
    console.log(
      `[seed] inserted ${result.insertedLists.length} lists for ${identity.email}: ${result.insertedLists.join(", ")}`,
    );
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    if (err instanceof SeedInterrupted) {
      console.error(err.message);
      process.exit(3);
    }
    console.error("[seed] failed", err);
    process.exit(1);
  });
