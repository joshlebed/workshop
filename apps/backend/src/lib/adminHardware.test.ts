import { describe, expect, it } from "vitest";
import { type DeviceUse, hardwareDistribution } from "./adminHardware.js";

const use = (
  userId: string,
  modelId: string,
  model: string,
  lastSeen: number,
  platform = "ios",
): DeviceUse => ({ userId, platform, modelId, model, lastSeen });

describe("hardwareDistribution", () => {
  it("counts an account on every model it used and once on its latest", () => {
    const d = hardwareDistribution([
      use("a", "iPhone12,1", "iPhone 11", 5),
      use("a", "iPad16,8", "iPad Air 11-inch (M4)", 3),
      use("b", "iPhone12,1", "iPhone 11", 1),
    ]);
    expect(d).toMatchObject({ accounts: 2, reported: 2, multiModel: 1 });
    expect(d.models).toEqual([
      { label: "iPhone 11", accounts: 2, latestAccounts: 2 },
      { label: "iPad Air 11-inch (M4)", accounts: 1, latestAccounts: 0 },
    ]);
  });

  it("puts each account without a model in one group, and none who reported one", () => {
    const d = hardwareDistribution([
      use("a", "iPhone12,1", "iPhone 11", 1),
      use("a", "", "", 9, "web"),
      use("a", "", "", 9),
      use("b", "", "", 1, "web"),
      use("b", "", "", 1),
      use("c", "", "", 1, "web"),
      use("d", "", "", 1, "unknown"),
      use("d", "", "", 1, "web"),
    ]);
    expect(d.unreported).toEqual([
      { platform: "ios", accounts: 1 },
      { platform: "web", accounts: 1 },
      { platform: "other", accounts: 1 },
    ]);
    expect(d.models).toEqual([{ label: "iPhone 11", accounts: 1, latestAccounts: 1 }]);
    expect(d.reported + d.unreported.reduce((n, u) => n + u.accounts, 0)).toBe(d.accounts);
  });

  it("names a code once: a real name beats the bare code, and shared names merge", () => {
    const d = hardwareDistribution([
      use("a", "iPhone19,2", "iPhone 18 Pro", 1),
      use("b", "iPhone19,2", "iPhone19,2", 9),
      use("c", "iPad16,1", "iPad mini", 1),
      use("d", "iPad16,2", "iPad mini", 1),
      use("e", "iPhone99,1", "iPhone99,1", 1),
    ]);
    expect(d.models.map((m) => [m.label, m.accounts])).toEqual([
      ["iPad mini", 2],
      ["iPhone 18 Pro", 2],
      ["iPhone99,1", 1],
    ]);
  });
});
