import type { AdminAnalyticsHardware } from "@workshop/shared";
import { describe, expect, it } from "vitest";
import { hardwareCoverage, hardwareNote, hardwareRows } from "./hardware";

const data: AdminAnalyticsHardware = {
  label: "iPhone and iPad models",
  description: "",
  since: "2026-12-22",
  through: "2026-12-27T23:30:00.000Z",
  accounts: 8,
  reported: 5,
  multiModel: 1,
  models: [
    { label: "iPhone 16", accounts: 3, latestAccounts: 2 },
    { label: "iPhone SE (3rd generation)", accounts: 2, latestAccounts: 3 },
    { label: "iPad mini", accounts: 1, latestAccounts: 0 },
  ],
  unreported: [
    { platform: "ios", accounts: 1 },
    { platform: "web", accounts: 2 },
  ],
};

describe("hardware card", () => {
  it("lists every model as a share of all accounts", () => {
    const { models, unreported } = hardwareRows(data, "all");
    expect(models.map((r) => [r.label, r.value, r.detail])).toEqual([
      ["iPhone 16", 3, "37.5%"],
      ["iPhone SE (3rd gen)", 2, "25.0%"],
      ["iPad mini", 1, "12.5%"],
    ]);
    expect(unreported.map((r) => [r.label, r.value, r.detail])).toEqual([
      ["iOS app, model unknown", 1, "12.5%"],
      ["Web only", 2, "25.0%"],
    ]);
  });

  it("re-ranks by latest model and drops models nobody is on, adding up to every account", () => {
    const { models, unreported } = hardwareRows(data, "latest");
    expect(models.map((r) => r.label)).toEqual(["iPhone SE (3rd gen)", "iPhone 16"]);
    expect([...models, ...unreported].reduce((n, r) => n + r.value, 0)).toBe(data.accounts);
  });

  it("says what is covered in UTC and whether rows overlap", () => {
    expect(hardwareCoverage(data)).toBe(
      "Dec 22, 2026 to Dec 27, 2026 (UTC). 5 of 8 accounts reported a model (62.5%).",
    );
    expect(hardwareNote(data, "all")).toContain("1 account used more than one model and counts on");
    expect(hardwareNote({ ...data, multiModel: 2 }, "all")).toContain("2 accounts used");
    expect(hardwareNote({ ...data, multiModel: 0 }, "all")).toBe(
      "No account used more than one model.",
    );
    expect(hardwareNote(data, "latest")).toContain("counts once");
  });
});
