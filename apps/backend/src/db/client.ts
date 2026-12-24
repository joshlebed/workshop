import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { getConfig } from "../lib/config.js";
import { createDbRouter } from "./router.js";
import * as schema from "./schema.js";

let cached: ReturnType<typeof drizzle> | null = null;

// A real postgres-js option its types omit. Zero needs this package's
// patches/postgres.patch, or `sql.begin` crashes. The patch is kept out of the
// repo-root patches/, where any change forces new iOS builds of both apps.
const NO_PIPELINE = { max_pipeline: 0 };

export function connect(databaseUrl: string) {
  const isLocalDb = /@(localhost|127\.0\.0\.1)[:/]/.test(databaseUrl);
  return postgres(databaseUrl, {
    ssl: isLocalDb ? false : "require",
    max: 1,
    idle_timeout: 20,
    // Per-attempt connect cap. Kept low so `withDbRetry` (db/retry.ts) can fit
    // a second connect attempt within the 15s Lambda timeout when Neon's
    // serverless compute is mid-wake after scaling to zero. If you change this,
    // update `attemptCostMs` in db/retry.ts to match.
    connect_timeout: 5,
    // Supabase's transaction-mode pooler can return mismatched rows for
    // pipelined queries and keeps no prepared statements between transactions.
    ...NO_PIPELINE,
    prepare: false,
  });
}

export function getDb() {
  if (cached) return cached;
  const { databaseUrl, databaseStandbyUrl } = getConfig();
  const primary = connect(databaseUrl);
  if (!databaseStandbyUrl) {
    cached = drizzle(primary, { schema });
    return cached;
  }
  // Lazy: neither client opens a socket until its first statement.
  const standby = connect(databaseStandbyUrl);
  // drizzle installs its date and JSON codecs on the client it is given, so
  // give it each real client before the router that fronts them.
  drizzle(primary);
  drizzle(standby);
  const { client } = createDbRouter(primary, standby);
  cached = drizzle({ client, schema });
  return cached;
}
