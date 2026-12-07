// Which analytics numbers belong to which Metrics section. One response
// (`GET /v1/admin/analytics`) feeds three sections; these pick each one's
// share. A stat or series the server adds later that is listed nowhere lands
// under Activity, so a new number is never silently dropped.

import type { AdminAnalyticsResponse, AdminAnalyticsSeries } from "@workshop/shared";

export type AnalyticsView = "activity" | "activation" | "health";

export interface AnalyticsStat {
  key: string;
  label: string;
  value: number;
  /** `danger` for a count that should be zero and is not. */
  tone: "primary" | "danger";
}

const HEALTH_STATS = ["requests_24h", "errors_24h"];
const HEALTH_SERIES = ["requests"];
const ACTIVATION_SERIES = ["push_os_granted"];
/** The stat that is a problem whenever it is above zero. */
export const ERRORS_STAT = "errors_24h";

/** Headline numbers for a section, in the server's order. Activation has none. */
export function analyticsStats(
  data: Pick<AdminAnalyticsResponse, "stats">,
  view: AnalyticsView,
): AnalyticsStat[] {
  if (view === "activation") return [];
  return data.stats
    .filter((s) => HEALTH_STATS.includes(s.key) === (view === "health"))
    .map((s) => ({ ...s, tone: s.key === ERRORS_STAT && s.value > 0 ? "danger" : "primary" }));
}

/** The series a section charts, in the server's order. */
export function analyticsSeries(
  data: Pick<AdminAnalyticsResponse, "series">,
  view: AnalyticsView,
): AdminAnalyticsSeries[] {
  return data.series.filter((s) => {
    if (HEALTH_SERIES.includes(s.key)) return view === "health";
    if (ACTIVATION_SERIES.includes(s.key)) return view === "activation";
    return view === "activity";
  });
}

/** One stat's value by key, or null when the response lacks it. */
export function statValue(
  data: Pick<AdminAnalyticsResponse, "stats"> | undefined,
  key: string,
): number | null {
  return data?.stats.find((s) => s.key === key)?.value ?? null;
}
