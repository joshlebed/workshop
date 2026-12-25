import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { getConfig } from "../lib/config.js";
import { openCountedSocket } from "./egress.js";
import * as schema from "./schema.js";

let cached: ReturnType<typeof drizzle> | null = null;

// Real postgres-js options its types omit.
const COUNTED = { socket: openCountedSocket };
// Zero needs this package's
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
    ...COUNTED,
    prepare: false,
  });
}

export function getDb() {
  if (cached) return cached;
  cached = drizzle(connect(getConfig().databaseUrl), { schema });
  return cached;
}
