// What the hardware card shows for each of its two views. React-free so the
// percentages and wording are unit-tested.

import type { AdminAnalyticsHardware } from "@workshop/shared";
import type { AdminAnalyticsPlatform } from "@workshop/shared/constants";

/** `all` counts an account on every model it used; `latest` only on its newest. */
export type HardwareView = "all" | "latest";

export interface HardwareRow {
  label: string;
  value: number;
  /** Share of every account in the range, including those with no model. */
  detail: string;
}

const UNREPORTED_LABELS: Record<AdminAnalyticsPlatform, string> = {
  ios: "iOS app, model unknown",
  web: "Web only",
  other: "Other / unknown",
};

const plural = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "account" : "accounts"}`;

function share(value: number, total: number): string {
  return `${total > 0 ? ((value / total) * 100).toFixed(1) : "0.0"}%`;
}

/** `2026-12-22` or an ISO time → "Dec 22, 2026", in UTC like the counts. */
function utcDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function hardwareRows(
  data: AdminAnalyticsHardware,
  view: HardwareView,
): { models: HardwareRow[]; unreported: HardwareRow[] } {
  const row = (label: string, value: number) => ({
    label,
    value,
    detail: share(value, data.accounts),
  });
  return {
    models: data.models
      .map((m) =>
        row(
          m.label.replace(/ generation\)/g, " gen)"),
          view === "latest" ? m.latestAccounts : m.accounts,
        ),
      )
      .filter((r) => r.value > 0)
      .sort((a, b) => b.value - a.value),
    unreported: data.unreported.map((u) => row(UNREPORTED_LABELS[u.platform], u.accounts)),
  };
}

export function hardwareCoverage(data: AdminAnalyticsHardware): string {
  return `${utcDate(data.since)} to ${utcDate(data.through)} (UTC). ${data.reported.toLocaleString("en-US")} of ${plural(data.accounts)} reported a model (${share(data.reported, data.accounts)}).`;
}

/** Whether the rows can add up to more than the accounts, and why. */
export function hardwareNote(data: AdminAnalyticsHardware, view: HardwareView): string {
  if (view === "latest") return "Each account counts once, on the model it used last.";
  if (data.multiModel === 0) return "No account used more than one model.";
  return `${plural(data.multiModel)} used more than one model and ${
    data.multiModel === 1 ? "counts" : "count"
  } on each, so the rows add up to more than 100%.`;
}
