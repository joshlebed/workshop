import { describe, expect, it } from "vitest";
import { hasModule, isModuleName, MODULE_NAMES, normalizeModules } from "./modules.js";

describe("module-name helpers", () => {
  it("MODULE_NAMES contains the registered modules", () => {
    expect([...MODULE_NAMES]).toEqual(["todo", "ranking", "leaderboard", "sources", "letterboxd"]);
  });

  it("isModuleName accepts every registered name", () => {
    for (const m of MODULE_NAMES) expect(isModuleName(m)).toBe(true);
  });

  it("isModuleName rejects unknown values", () => {
    expect(isModuleName("made_up")).toBe(false);
    expect(isModuleName(42)).toBe(false);
    expect(isModuleName(null)).toBe(false);
  });

  it("normalizeModules dedups and preserves canonical order", () => {
    expect(normalizeModules(["ranking", "ranking", "todo"])).toEqual(["todo", "ranking"]);
  });

  it("normalizeModules drops unknown names", () => {
    expect(normalizeModules(["todo", "made_up"])).toEqual(["todo"]);
  });

  it("hasModule", () => {
    expect(hasModule(["todo"], "todo")).toBe(true);
    expect(hasModule(["todo"], "ranking")).toBe(false);
  });
});
