import { beforeEach, describe, expect, it, vi } from "vitest";

const { disk, download } = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  download: vi.fn<(uri: string) => Promise<boolean>>(),
}));

vi.mock("@workshop/api-client/config", () => ({ API_URL: "https://api.test" }));
vi.mock("../../lib/deviceCache", () => ({
  deviceCacheGet: (key: string) => disk.get(key) ?? null,
  deviceCacheSet: (key: string, value: string) => disk.set(key, value),
}));
vi.mock("../../lib/storedImage", () => ({ storeImageOnPhone: download }));

const DAY = 24 * 60 * 60 * 1000;
const T0 = 20_000 * DAY;

/** A fresh launch: nothing in memory, whatever is on the phone stays. */
async function launch() {
  vi.resetModules();
  return (await import("./gameIconUrl")).storedGameIconUrl;
}

describe("storedGameIconUrl", () => {
  beforeEach(() => {
    disk.clear();
    download.mockReset();
    download.mockResolvedValue(true);
  });

  it("keeps one address across launches for a week, with no download", async () => {
    const first = (await launch())("g1", T0);
    expect(first).toBe("https://api.test/v1/game-icons/g1?d=20000");
    expect((await launch())("g1", T0 + 6 * DAY)).toBe(first);
    expect(download).not.toHaveBeenCalled();
  });

  it("shows the old icon while the new one downloads, then the new one", async () => {
    const url = await launch();
    const old = url("g1", T0);
    const later = T0 + 7 * DAY;
    expect(url("g1", later)).toBe(old);
    expect(url("g1", later)).toBe(old);
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith("https://api.test/v1/game-icons/g1?d=20007");
    await vi.waitFor(() => expect(url("g1", later)).toContain("d=20007"));
    expect((await launch())("g1", later)).toContain("d=20007");
  });

  it.each([
    ["fails", () => Promise.resolve(false)],
    ["throws", () => Promise.reject(new Error("offline"))],
  ])("keeps the old icon and tries again when the download %s", async (_name, result) => {
    download.mockImplementation(result);
    const url = await launch();
    const old = url("g1", T0);
    const later = T0 + 9 * DAY;
    expect(url("g1", later)).toBe(old);
    await vi.waitFor(() => {
      expect(url("g1", later)).toBe(old);
      expect(download.mock.calls.length).toBeGreaterThan(1);
    });
  });

  it("starts over from a record it cannot read, or one from a clock set ahead", async () => {
    disk.set("game-icon-days", "{nope");
    expect((await launch())("g1", T0)).toContain("d=20000");
    disk.set("game-icon-days", JSON.stringify({ g1: 99_999, g2: "x" }));
    const url = await launch();
    expect(url("g1", T0)).toContain("d=20000");
    expect(url("g2", T0)).toContain("d=20000");
  });
});
