import { describe, expect, it } from "vitest";
import { ADMIN_GROUPS, adminSectionInfo, adminSectionParam, resolveAdminSection } from "./sections";

describe("admin sections", () => {
  it("lands on Today when the tab is absent or unknown", () => {
    expect(resolveAdminSection(undefined)).toBe("today");
    expect(resolveAdminSection("")).toBe("today");
    expect(resolveAdminSection("nope")).toBe("today");
    expect(resolveAdminSection(["feedback"])).toBe("today");
  });

  it("keeps the tab values old links and runbooks use", () => {
    for (const tab of ["overview", "users", "playtime", "push", "feedback"]) {
      expect(resolveAdminSection(tab)).toBe(tab);
    }
    expect(resolveAdminSection("tools")).toBe("impersonate");
  });

  it("lists every section once, with a label and a summary", () => {
    const keys = ADMIN_GROUPS.flatMap((g) => g.sections.map((s) => s.key));
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      const info = adminSectionInfo(key);
      expect(info.label.length).toBeGreaterThan(0);
      expect(info.summary.length).toBeGreaterThan(0);
      expect(resolveAdminSection(adminSectionParam(key))).toBe(key);
    }
  });

  it("puts the daily stops first, outside any group", () => {
    expect(ADMIN_GROUPS[0]?.label).toBeNull();
    expect(ADMIN_GROUPS[0]?.sections.map((s) => s.key)).toEqual(["today", "feedback"]);
  });
});
