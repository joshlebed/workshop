import { authResponseSchema, meSchema } from "@workshop/shared/auth";
import { joinChallengeLinkResponseSchema } from "@workshop/shared/challengeLinks";
import { rows } from "@workshop/shared/lenient";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiError, ApiResponseShapeError, INVALID_RESPONSE_CODE } from "./apiError";
import { recordClientDiagnostic } from "./clientDiagnostics";
import { installSession, RequestSession } from "./requestSession";

vi.mock("./clientDiagnostics", () => ({ recordClientDiagnostic: vi.fn() }));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { version: "1.2.3" } },
}));
vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

let apiRequest: typeof import("./api").apiRequest;
let configureApiClient: typeof import("./api").configureApiClient;
let apiRequestParsed: typeof import("./api").apiRequestParsed;

function installTestSession(token: string, refresh: () => Promise<string | null>) {
  const session = new RequestSession(token, async () => {
    const next = await refresh();
    if (next) session.rotate(next);
    return next;
  });
  installSession(session);
  return () => session.retire();
}

beforeAll(async () => {
  process.env.EXPO_PUBLIC_API_URL = "https://api.example.test";
  ({ apiRequest, apiRequestParsed, configureApiClient } = await import("./api"));
  configureApiClient({ client: "workshop" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(recordClientDiagnostic).mockClear();
});

describe("apiRequest managed-session retry", () => {
  it("counts a retired retry once without passing its token or body", async () => {
    const held = Promise.withResolvers<Response>();
    const retry = Promise.withResolvers<void>();
    const mock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("{}", { status: 401 }))
      .mockImplementationOnce(async () => {
        retry.resolve();
        return held.promise;
      });
    vi.stubGlobal("fetch", mock);
    const leave = installTestSession("expired", async () => "rotated");
    const post = apiRequest({
      method: "PUT",
      path: "/private",
      body: { personal: true },
      token: "expired",
    });
    await retry.promise;
    leave();
    held.resolve(Response.json({}));
    await expect(post).rejects.toMatchObject({ name: "AbortError" });
    expect(recordClientDiagnostic).toHaveBeenCalledExactlyOnceWith("stale_request", "workshop");
  });

  it("refreshes once after a 401 and retries with the new access token", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "expired", code: "UNAUTHORIZED" }), { status: 401 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const refresh = vi.fn(async () => "fresh-access");
    const unregister = installTestSession("expired-access", refresh);

    await expect(
      apiRequest<{ ok: boolean }>({ method: "GET", path: "/v1/example", token: "expired-access" }),
    ).resolves.toEqual({ ok: true });

    expect(refresh).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstInit = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const retryInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(firstInit.credentials).toBe("include");
    expect((firstInit.headers as Record<string, string>)["X-Workshop-Client"]).toBe("workshop");
    expect((firstInit.headers as Record<string, string>)["X-Workshop-Session-Version"]).toBe("2");
    expect((retryInit.headers as Record<string, string>).Authorization).toBe("Bearer fresh-access");
    unregister();
  });

  it("sends the configured HighScore client identity", async () => {
    configureApiClient({ client: "highscore" });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await apiRequest({ method: "GET", path: "/v1/example" });

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)["X-Workshop-Client"]).toBe("highscore");
    configureApiClient({ client: "workshop" });
  });

  it("sends only the available model and OS fields and clears them on reconfiguration", async () => {
    const device = {
      modelName: "iPhone 16",
      modelId: "iPhone17,3",
      osVersion: "27.2",
      deviceName: "Private name",
    };
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    for (const metadata of [device, { ...device, modelName: null }]) {
      configureApiClient({ client: "highscore", device: metadata });
      await apiRequest({ method: "GET", path: "/v1/example" });
    }
    configureApiClient({ client: "workshop" });
    await apiRequest({ method: "GET", path: "/v1/example" });

    const headers = fetchMock.mock.calls.map(([, init]) => init?.headers);
    expect(headers[0]).toMatchObject({
      "X-Workshop-Device-Model": "iPhone 16",
      "X-Workshop-Device-Model-Id": "iPhone17,3",
      "X-Workshop-OS-Version": "27.2",
    });
    expect(JSON.stringify(headers)).not.toContain(device.deviceName);
    expect(headers[1]).not.toHaveProperty("X-Workshop-Device-Model");
    expect(headers[1]).toHaveProperty("X-Workshop-Device-Model-Id", "iPhone17,3");
    expect(headers[2]).not.toHaveProperty("X-Workshop-Device-Model-Id");
    expect(headers[2]).not.toHaveProperty("X-Workshop-OS-Version");
  });

  it("does not recurse when auth retry is disabled", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: "expired", code: "UNAUTHORIZED" }), { status: 401 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const refresh = vi.fn(async () => "fresh-access");
    const unregister = installTestSession("expired-access", refresh);

    await expect(
      apiRequest({
        method: "POST",
        path: "/v1/auth/refresh",
        token: "expired-access",
        authRetry: false,
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(refresh).not.toHaveBeenCalled();
    unregister();
  });
});

const user = {
  id: "user-1",
  email: "josh@example.test",
  displayName: "Josh",
  isAdmin: false,
  avatarUrl: null,
  letterboxdUsername: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("apiRequestParsed", () => {
  it("returns a current managed-session body as parsed", async () => {
    const body = {
      user,
      token: "access",
      refreshToken: "refresh",
      sessionMode: "managed",
      needsDisplayName: false,
      impersonation: null,
    };
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(json(body)));

    await expect(
      apiRequestParsed({ schema: authResponseSchema, method: "POST", path: "/v1/auth/refresh" }),
    ).resolves.toEqual(body);
  });

  it("fills legacy gaps the way the clients did (impersonation → null)", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(json({ user, token: "legacy", needsDisplayName: true })),
    );

    const parsed = await apiRequestParsed({
      schema: authResponseSchema,
      method: "POST",
      path: "/v1/auth/session",
      token: "legacy",
    });
    expect(parsed.impersonation).toBeNull();
    expect(parsed.sessionMode).toBeUndefined();

    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(json({ user })));
    await expect(
      apiRequestParsed({ schema: meSchema, method: "GET", path: "/v1/auth/me", token: "legacy" }),
    ).resolves.toEqual({ user, impersonation: null });
  });

  it("throws ApiResponseShapeError with the 2xx status and no received values", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(json({ user, refreshToken: "secret-refresh", needsDisplayName: "no" })),
    );

    const error = await apiRequestParsed({
      schema: authResponseSchema,
      method: "POST",
      path: "/v1/auth/refresh",
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiResponseShapeError);
    expect(recordClientDiagnostic).toHaveBeenCalledExactlyOnceWith("invalid_response", "workshop");
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 200,
      code: "INTERNAL",
      message: "Unexpected response from the server.",
      details: {
        code: INVALID_RESPONSE_CODE,
        path: "/v1/auth/refresh",
        issues: expect.arrayContaining([
          { path: "token", code: "invalid_type" },
          { path: "needsDisplayName", code: "invalid_type" },
        ]),
      },
    });
    expect(JSON.stringify((error as ApiError).details)).not.toContain("secret-refresh");
  });

  it("keeps a body with a bad row and counts the repair once", async () => {
    const schema = z.object({ games: rows(z.object({ id: z.string() })) });
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockImplementation(async () => json({ games: [{ id: "a" }, { id: 1 }, null] })),
    );
    await expect(apiRequestParsed({ schema, method: "GET", path: "/v1/games" })).resolves.toEqual({
      games: [{ id: "a" }],
    });
    expect(recordClientDiagnostic).toHaveBeenCalledExactlyOnceWith("repaired_response", "workshop");
  });

  it("names errorPath, not a token-bearing path, and sends the POST once", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json({ status: "accepted", friend: null, instant: true }, 201));
    vi.stubGlobal("fetch", fetchMock);

    const error = await apiRequestParsed({
      schema: joinChallengeLinkResponseSchema,
      method: "POST",
      path: "/v1/challenge-links/secret-link-token/join",
      errorPath: "/v1/challenge-links/:token/join",
      token: "access",
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiResponseShapeError);
    expect(error).toMatchObject({
      status: 201,
      details: { code: INVALID_RESPONSE_CODE, path: "/v1/challenge-links/:token/join" },
    });
    expect(JSON.stringify(error)).not.toContain("secret-link-token");
    expect(String((error as Error).message)).not.toContain("secret-link-token");
    expect(recordClientDiagnostic).toHaveBeenCalledExactlyOnceWith("invalid_response", "workshop");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("rejects an empty 2xx body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 200 })),
    );
    await expect(
      apiRequestParsed({ schema: meSchema, method: "GET", path: "/v1/auth/me" }),
    ).rejects.toBeInstanceOf(ApiResponseShapeError);
  });

  it("keeps the error envelope behaviour: a 401 is an ApiError, not a shape error", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(json({ error: "expired", code: "UNAUTHORIZED" }, 401)),
    );
    const error = await apiRequestParsed({
      schema: authResponseSchema,
      method: "POST",
      path: "/v1/auth/refresh",
      authRetry: false,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(ApiResponseShapeError);
    expect(error).toMatchObject({ status: 401, code: "UNAUTHORIZED", message: "expired" });
  });

  it("refreshes once on a 401 and parses the retried body", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ error: "expired", code: "UNAUTHORIZED" }, 401))
      .mockResolvedValueOnce(json({ user }));
    vi.stubGlobal("fetch", fetchMock);
    const refresh = vi.fn(async () => "fresh-access");
    const unregister = installTestSession("old", refresh);

    await expect(
      apiRequestParsed({ schema: meSchema, method: "GET", path: "/v1/auth/me", token: "old" }),
    ).resolves.toEqual({ user, impersonation: null });
    expect(refresh).toHaveBeenCalledOnce();
    const retryInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect((retryInit.headers as Record<string, string>).Authorization).toBe("Bearer fresh-access");
    unregister();
  });
});
