import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-constants", () => ({ default: { expoConfig: { version: "1.2.3" } } }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

type Module = typeof import("./clientDiagnostics");
let recordClientDiagnostic: Module["recordClientDiagnostic"];
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

// Fresh module per test: counts, sends and the off switch are per app run.
beforeEach(async () => {
  process.env.EXPO_PUBLIC_API_URL = "https://api.example.test";
  vi.resetModules();
  vi.useFakeTimers();
  fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  ({ recordClientDiagnostic } = await import("./clientDiagnostics"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const sentBody = (call = 0) => JSON.parse(String(fetchMock.mock.calls[call]?.[1]?.body));

describe("recordClientDiagnostic", () => {
  it("defers and coalesces every record in a window into one cookie-less send", async () => {
    recordClientDiagnostic("stale_request", "highscore");
    recordClientDiagnostic("stale_request", null);
    recordClientDiagnostic("invalid_response", "highscore");
    expect(fetchMock).not.toHaveBeenCalled();

    await vi.runAllTimersAsync();
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://api.example.test/v1/client/diagnostics");
    expect(init).toMatchObject({ method: "POST", credentials: "omit" });
    expect(init?.headers).toEqual({ "Content-Type": "text/plain" });
    expect(sentBody()).toEqual({
      client: "highscore",
      platform: "ios",
      appVersion: "1.2.3",
      counts: { stale_request: 2, invalid_response: 1 },
    });
  });

  it("clamps a runaway count to the shared cap", async () => {
    for (let i = 0; i < 5000; i++) recordClientDiagnostic("invalid_response", "workshop");
    await vi.runAllTimersAsync();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(sentBody().counts).toEqual({ invalid_response: 1000 });
  });

  it("stops after three sends in one run", async () => {
    for (let i = 0; i < 6; i++) {
      recordClientDiagnostic("stale_request", "workshop");
      await vi.runAllTimersAsync();
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["an error status", () => fetchMock.mockResolvedValue(new Response("", { status: 429 }))],
    ["a network failure", () => fetchMock.mockRejectedValue(new TypeError("offline"))],
    [
      "a synchronous throw",
      () =>
        fetchMock.mockImplementation(() => {
          throw new TypeError("bad url");
        }),
    ],
  ])("turns itself off after %s, without a retry", async (_label, fail) => {
    fail();
    recordClientDiagnostic("stale_request", "workshop");
    await vi.runAllTimersAsync();
    recordClientDiagnostic("stale_request", "workshop");
    await vi.runAllTimersAsync();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops a window that was already queued when a send failed", async () => {
    let fail: (e: Error) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise<Response>((_, reject) => (fail = reject)));
    recordClientDiagnostic("stale_request", "workshop");
    await vi.advanceTimersByTimeAsync(60_000);
    recordClientDiagnostic("stale_request", "workshop"); // queued while the first is in flight
    fail(new TypeError("offline"));
    await vi.runAllTimersAsync();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
