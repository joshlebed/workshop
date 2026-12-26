import { getConfig } from "../lib/config.js";
import type { DbClient } from "../lib/sql.js";
import { getDb } from "./client.js";

// Only local development and Supabase's dedicated read-only session pool.
// Reject the app URL before connecting, even when a script loads a stale .env.
function isOpsReadUrl(value: string): boolean {
  const url = URL.parse(value);
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol)) return false;
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return true;
  return (
    url.hostname.endsWith(".pooler.supabase.com") &&
    url.port === "5432" &&
    /^workshop_readonly\.[a-z0-9]+$/.test(url.username) &&
    !url.search
  );
}

export function opsRead<T>(read: (db: DbClient) => Promise<T>): Promise<T> {
  process.env.SESSION_SECRET ??= "ops-read-only-session-secret-unused";
  if (!process.env.DATABASE_URL || !isOpsReadUrl(getConfig().databaseUrl)) {
    throw new Error("Use a local DATABASE_URL or scripts/db-url.sh readonly for production.");
  }
  // A session SET can leak to the next borrower of a pooled connection.
  return getDb().transaction(read, { accessMode: "read only" });
}
