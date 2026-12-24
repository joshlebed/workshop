import type postgres from "postgres";
import { logger } from "../lib/logger.js";

/**
 * TEMPORARY: follows the production database from Neon to Supabase (and back)
 * without failing a request. Remove with `DATABASE_STANDBY_URL` after sign-off.
 *
 * `scripts/db-move.ts` hands authority over by renaming the old database's
 * `public` schema to `public_moved`. From that commit every app statement there
 * fails to resolve its tables, whoever sends it. The router takes that refusal,
 * confirms the rename on the same connection, and runs the statement — or the
 * whole rolled-back transaction — on the other database.
 *
 * Re-running is safe because the refused statement never executed and a refused
 * transaction rolled back. Any other error passes through untouched, so a write
 * whose outcome is unknown is never repeated.
 */
export const MOVED_SCHEMA = "public_moved";

/** undefined_table, undefined_object (enum casts), invalid_schema_name, … */
const UNRESOLVED_NAME = /^(42|3F)/;

/** old → new, plus one more in case a hand-back lands in between. */
const MAX_HOPS = 2;

type Client = postgres.Sql;

function sqlState(error: unknown): string | undefined {
  // Inside a transaction callback drizzle wraps the driver error in `cause`.
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current != null; depth++) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === "string") return code;
    current = cause;
  }
  return undefined;
}

export function createDbRouter(primary: Client, standby: Client) {
  const clients = [primary, standby] as const;
  let active: 0 | 1 = 0;

  async function hasMoved(client: Client): Promise<boolean> {
    const rows = await client.unsafe("select 1 from pg_namespace where nspname = $1", [
      MOVED_SCHEMA,
    ]);
    return rows.length > 0;
  }

  async function run<T>(attempt: (client: Client) => PromiseLike<T>): Promise<T> {
    for (let hop = 0; ; hop++) {
      const index = active;
      const client = clients[index];
      try {
        return await attempt(client);
      } catch (error) {
        if (hop >= MAX_HOPS || !UNRESOLVED_NAME.test(sqlState(error) ?? "")) throw error;
        if (!(await hasMoved(client))) throw error;
        // Concurrent statements in this container can all be refused; move once.
        if (active === index) {
          active = index === 0 ? 1 : 0;
          logger.warn("db route moved", { from: index, to: active });
        }
      }
    }
  }

  /**
   * The slice of postgres-js that drizzle's session uses. Transactions go
   * through `begin`, whose callback receives the real transaction client, so
   * statements inside one can never be split across databases.
   */
  const client = {
    options: primary.options,
    unsafe(query: string, params?: never[], options?: postgres.UnsafeQueryOptions) {
      const rows = () => run((c) => c.unsafe(query, params, options));
      return {
        values: () => run((c) => c.unsafe(query, params, options).values()),
        // biome-ignore lint/suspicious/noThenProperty: postgres-js queries are lazy thenables, and drizzle awaits this one directly.
        then: (...args: Parameters<Promise<unknown>["then"]>) => rows().then(...args),
        catch: (...args: Parameters<Promise<unknown>["catch"]>) => rows().catch(...args),
        finally: (...args: Parameters<Promise<unknown>["finally"]>) => rows().finally(...args),
      };
    },
    begin<T>(callback: (tx: postgres.TransactionSql) => Promise<T>) {
      return run((c) => c.begin(callback) as Promise<T>);
    },
    end: async (options?: { timeout?: number }) => {
      await Promise.all(clients.map((c) => c.end(options)));
    },
  };

  return { client: client as unknown as Client, activeIndex: () => active };
}
