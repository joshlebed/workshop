import type { AdminAnalyticsSeries, AdminAnalyticsStat } from "@workshop/shared";
import { describe, expect, it } from "vitest";
import { analyticsSeries, analyticsStats, statValue } from "./analyticsView";

const stat = (key: string, value = 1): AdminAnalyticsStat => ({ key, label: key, value });
const series = (key: string): AdminAnalyticsSeries => ({
  key,
  label: key,
  description: "",
  points: [],
});

const data = {
  stats: [
    stat("active_today", 18),
    stat("scores_7d", 758),
    stat("requests_24h", 737),
    stat("errors_24h", 0),
  ],
  series: ["dau", "mau", "scores", "scorers", "push_os_granted", "new_users", "requests"].map(
    series,
  ),
};

describe("analytics sections", () => {
  it("gives Activity the product numbers and API & versions the backend ones", () => {
    expect(analyticsStats(data, "activity").map((s) => s.key)).toEqual([
      "active_today",
      "scores_7d",
    ]);
    expect(analyticsStats(data, "health").map((s) => s.key)).toEqual([
      "requests_24h",
      "errors_24h",
    ]);
    expect(analyticsStats(data, "activation")).toEqual([]);
  });

  it("puts every series in exactly one section", () => {
    const views = ["activity", "activation", "health"] as const;
    const placed = views.flatMap((v) => analyticsSeries(data, v).map((s) => s.key));
    expect([...placed].sort()).toEqual(data.series.map((s) => s.key).sort());
    expect(analyticsSeries(data, "health").map((s) => s.key)).toEqual(["requests"]);
    expect(analyticsSeries(data, "activation").map((s) => s.key)).toEqual(["push_os_granted"]);
  });

  it("shows a number it has never heard of under Activity", () => {
    const extra = { stats: [stat("brand_new")], series: [series("brand_new")] };
    expect(analyticsStats(extra, "activity")).toHaveLength(1);
    expect(analyticsSeries(extra, "activity")).toHaveLength(1);
  });

  it("marks server errors as danger only when there are some", () => {
    expect(analyticsStats(data, "health").find((s) => s.key === "errors_24h")?.tone).toBe(
      "primary",
    );
    const failing = { stats: [stat("errors_24h", 3)] };
    expect(analyticsStats(failing, "health")[0]?.tone).toBe("danger");
  });

  it("reads one stat by key", () => {
    expect(statValue(data, "active_today")).toBe(18);
    expect(statValue(data, "missing")).toBeNull();
    expect(statValue(undefined, "active_today")).toBeNull();
  });
});
