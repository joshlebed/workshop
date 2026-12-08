// The daily digest's two lines that come from the log, not the database:
// watched failures (`DIGEST_LOG_MESSAGES`) and refused requests
// (`DIGEST_REFUSED_REQUESTS`), both in lib/logWatch.ts.
//
// Two Logs Insights queries over the digest's day, run together. They are
// best effort: the digest is sent with or without them, and says so when the
// log could not be read.

import { runLogsInsightsQuery } from "../lib/logsInsights.js";
import { DIGEST_LOG_MESSAGES, DIGEST_REFUSED_REQUESTS } from "../lib/logWatch.js";

/** Leaves room for the digest's own query and the Discord post in 15s. */
const QUERY_TIMEOUT_MS = 7_000;

const MESSAGES_QUERY = `filter (level = "warn" or level = "error" or msg = "score_input_rejected")
| stats count() as n by msg
| sort n desc
| limit 500`;

const REFUSED_QUERY = `filter kind = "request" and status >= 400 and status < 500
| stats count() as n by status, coalesce(route, path, "?") as rt
| sort n desc
| limit 500`;

export interface LogCount {
  label: string;
  count: number;
}

export interface DigestLogCounts {
  failures: LogCount[];
  refused: LogCount[];
}

type QueryRunner = typeof runLogsInsightsQuery;

/** Watched messages that were logged, most frequent first. */
export function toFailureCounts(rows: Record<string, string>[]): LogCount[] {
  return rows
    .map((row) => ({ label: row.msg ?? "", count: Math.round(Number(row.n) || 0) }))
    .filter((row) => row.count > 0 && DIGEST_LOG_MESSAGES.has(row.label))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** 4xx rows summed into the watched groups, in the list's order. */
export function toRefusedCounts(rows: Record<string, string>[]): LogCount[] {
  return DIGEST_REFUSED_REQUESTS.map((group) => ({
    label: group.label,
    count: rows
      .filter(
        (row) =>
          Number(row.status) === group.status && (!group.route || group.route.test(row.rt ?? "")),
      )
      .reduce((sum, row) => sum + Math.round(Number(row.n) || 0), 0),
  })).filter((row) => row.count > 0);
}

export async function loadDigestLogCounts(
  window: { start: Date; end: Date },
  runQuery: QueryRunner = runLogsInsightsQuery,
): Promise<DigestLogCounts> {
  const [messages, refused] = await Promise.all([
    runQuery({ queryString: MESSAGES_QUERY, ...window, timeoutMs: QUERY_TIMEOUT_MS }),
    runQuery({ queryString: REFUSED_QUERY, ...window, timeoutMs: QUERY_TIMEOUT_MS }),
  ]);
  return { failures: toFailureCounts(messages), refused: toRefusedCounts(refused) };
}
