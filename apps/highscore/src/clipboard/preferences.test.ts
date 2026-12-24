import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkCopy, clearExperiment, enable, getSetting, remember, seen } from "./preferences";

const { store, read, revision } = vi.hoisted(() => ({
  store: new Map<string, string>(),
  read: vi.fn(),
  revision: vi.fn(async () => 7),
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => ({ readChanged: read, revision }) }));
vi.mock("../lib/deviceCache", () => ({
  deviceCacheGet: (k: string) => store.get(k) ?? null,
  deviceCacheSet: (k: string, v: string) => store.set(k, v),
  deviceCacheRemove: (k: string) => store.delete(k),
}));

describe("device opt-in", () => {
  beforeEach(() => {
    clearExperiment();
    vi.clearAllMocks();
  });
  it("skips the setup copy and never reads for another account or after switching off", async () => {
    await checkCopy("a");
    expect(revision).not.toHaveBeenCalled();
    await enable("a");
    await checkCopy("b");
    expect(read).not.toHaveBeenCalled();
    read.mockResolvedValue({ revision: 8, text: "private message" });
    await checkCopy("a");
    expect(read).toHaveBeenCalledWith(7);
    await checkCopy("a");
    expect(read).toHaveBeenLastCalledWith(8);
    remember("fermi/91");
    expect(seen("fermi/91")).toBe(true);
    expect([...store.values()]).not.toContain("private message");
    clearExperiment();
    expect(seen("fermi/91")).toBe(false);
    await checkCopy("a");
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("pauses if iOS cannot supply a string, but ignores non-text items", async () => {
    await enable("a");
    read.mockResolvedValueOnce({ revision: 9 });
    await checkCopy("a");
    expect(getSetting()).toBe("a");
    read.mockResolvedValueOnce({ revision: 10, unavailable: true });
    await checkCopy("a");
    await checkCopy("a");
    expect(getSetting()).toBe("paused/a");
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("drops a pending result if disabled while the OS alert is open", async () => {
    await enable("a");
    read.mockResolvedValueOnce({ revision: 11, text: "some text" });
    const pending = checkCopy("a");
    clearExperiment();
    expect(await pending).toBeUndefined();
  });
});
