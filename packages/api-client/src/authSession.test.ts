import type { AuthResponse } from "@workshop/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./api";
import { AuthSession } from "./authSession";
import { currentSession } from "./requestSession";
import {
  clearSessionCredentials,
  persistSessionCredentials,
  readSessionCredentials,
} from "./sessionCredentials";

vi.mock("expo-constants", () => ({ default: { expoConfig: { version: "1" } } }));
vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
vi.mock("./storage", () => ({ getItem: async () => "1" }));
vi.mock("./sessionCredentials", () => ({
  readSessionCredentials: vi.fn(async () => ({
    canRefresh: true,
    refreshToken: null,
    accessToken: null,
  })),
  persistSessionCredentials: vi.fn(async () => {}),
  clearSessionCredentials: vi.fn(async () => {}),
}));

function response(id: string, token = id, admin?: string): AuthResponse {
  return {
    token,
    sessionMode: "managed",
    needsDisplayName: false,
    user: {
      id,
      displayName: id,
      email: null,
      avatarUrl: null,
      letterboxdUsername: null,
      isAdmin: false,
      createdAt: "",
      updatedAt: "",
    },
    impersonation: admin ? { adminUserId: admin, adminDisplayName: null, adminEmail: null } : null,
  };
}

const rejected = () => Response.json({ code: "UNAUTHORIZED", error: "expired" }, { status: 401 });
const fetchMock = vi.fn<typeof fetch>();
const leaveAccount = vi.fn(async () => {});
const makeAuth = () => new AuthSession({ devOptOutKey: "opt-out", leaveAccount });
const patch = (token: string) =>
  apiRequest({ method: "PATCH", path: "/v1/users/me", token, body: { displayName: "edit" } });
const cancelled = { name: "AbortError" };

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  currentSession()?.retire();
  vi.unstubAllGlobals();
});

describe("Account changes", () => {
  it.each([200, 401])(
    "ignores a delayed %i across A → signed out → B → A even if fetch ignores abort",
    async (status) => {
      const auth = makeAuth();
      await auth.enter(auth.snapshot().session, response("A"));
      const original = auth.snapshot().session;
      const held = Promise.withResolvers<Response>();
      fetchMock.mockReturnValueOnce(held.promise);
      const save = patch("A");
      await auth.leave(original);
      expect(leaveAccount).toHaveBeenCalledOnce();
      expect(clearSessionCredentials).toHaveBeenCalledOnce();
      await auth.enter(auth.snapshot().session, response("B"));
      expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      await expect(patch("A")).rejects.toMatchObject(cancelled);
      await auth.enter(auth.snapshot().session, response("A"));
      held.resolve(status === 200 ? Response.json({ user: response("A").user }) : rejected());
      await expect(save).rejects.toMatchObject(cancelled);
      expect(() => auth.applyProfile(original, response("A").user)).toThrow();
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );

  it.each([200, 401])("drops a delayed %i when impersonation starts or stops", async (status) => {
    const auth = makeAuth();
    const admin = response("admin");
    const player = response("player", "acting", "admin");
    await auth.enter(auth.snapshot().session, admin);
    for (const next of [player, admin]) {
      const original = auth.snapshot();
      const held = Promise.withResolvers<Response>();
      fetchMock.mockReturnValueOnce(held.promise);
      const save = patch(original.token ?? "");
      await auth.enter(original.session, next);
      held.resolve(status === 200 ? Response.json({ user: original.user }) : rejected());
      await expect(save).rejects.toMatchObject(cancelled);
      expect(auth.snapshot()).toMatchObject({ user: next.user, token: next.token });
    }
    expect(leaveAccount).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["sign out", "switch"])(
    "clears account data if SecureStore fails on %s",
    async (action) => {
      const auth = makeAuth();
      await auth.enter(auth.snapshot().session, response("A"));
      const session = auth.snapshot().session;
      const failing = action === "switch" ? persistSessionCredentials : clearSessionCredentials;
      vi.mocked(failing).mockRejectedValueOnce(new Error("locked"));
      const change = action === "switch" ? auth.enter(session, response("B")) : auth.leave(session);
      await expect(change).rejects.toThrow("locked");
      expect(leaveAccount).toHaveBeenCalledOnce();
      expect(auth.snapshot()).toMatchObject({ user: null, status: "unavailable" });
    },
  );

  it("composes both abort sources without AbortSignal.any", async () => {
    const auth = makeAuth();
    await auth.enter(auth.snapshot().session, response("A"));
    const caller = new AbortController();
    vi.stubGlobal("AbortSignal", {});
    const held = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(held.promise);
    const save = apiRequest({ method: "POST", path: "/test", token: "A", signal: caller.signal });
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);
    await auth.leave(auth.snapshot().session);
    expect(signal?.aborted).toBe(true);
    expect(caller.signal.aborted).toBe(false);
    held.resolve(Response.json({}));
    await expect(save).rejects.toMatchObject(cancelled);
  });

  it("does not mix a different profile with a valid bearer", async () => {
    const auth = makeAuth();
    await auth.enter(auth.snapshot().session, response("A"));
    expect(() => auth.applyProfile(auth.snapshot().session, response("B").user)).toThrow();
    expect(auth.snapshot()).toMatchObject({ user: { id: "A" }, token: "A" });
  });

  it.each([200, 401])(
    "a delayed refresh (%i) cannot replace or clear the next account",
    async (status) => {
      const auth = makeAuth();
      await auth.enter(auth.snapshot().session, response("A"));
      const held = Promise.withResolvers<Response>();
      const started = Promise.withResolvers<void>();
      fetchMock.mockResolvedValueOnce(rejected()).mockImplementationOnce(async () => {
        started.resolve();
        return held.promise;
      });
      const old = patch("A");
      await started.promise;
      await auth.enter(auth.snapshot().session, response("B", "B", "A"));
      fetchMock
        .mockResolvedValueOnce(rejected())
        .mockResolvedValueOnce(Response.json(response("B", "newB", "A")))
        .mockResolvedValueOnce(Response.json({ saved: true }));
      await expect(patch("B")).resolves.toEqual({ saved: true });
      held.resolve(status === 200 ? Response.json(response("A", "late")) : rejected());
      await expect(old).rejects.toMatchObject(cancelled);
      expect(auth.snapshot()).toMatchObject({ token: "newB", user: { id: "B" } });
      expect(clearSessionCredentials).not.toHaveBeenCalled();
      expect(persistSessionCredentials).toHaveBeenCalledTimes(3);
    },
  );

  it.each([response("B"), response("A", "other", "B")])(
    "never retries under a different refresh subject or actor",
    async (res) => {
      const auth = makeAuth();
      await auth.enter(auth.snapshot().session, response("A"));
      fetchMock.mockResolvedValueOnce(rejected()).mockResolvedValueOnce(Response.json(res));
      await expect(patch("A")).rejects.toMatchObject(cancelled);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(clearSessionCredentials).not.toHaveBeenCalled();
      expect(persistSessionCredentials).toHaveBeenCalledOnce();
      expect(leaveAccount).toHaveBeenCalledOnce();
      expect(auth.snapshot()).toMatchObject({ status: "unavailable", user: null, token: null });
    },
  );
});

describe("Same session", () => {
  it("rotates once for concurrent 401s and allows a slow 401 from before rotation", async () => {
    const auth = makeAuth();
    await auth.enter(auth.snapshot().session, response("A"));
    const held = Promise.withResolvers<Response>();
    fetchMock
      .mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce(rejected())
      .mockResolvedValueOnce(rejected())
      .mockResolvedValueOnce(Response.json(response("A", "fresh")))
      .mockImplementation(async () => Response.json({ saved: true }));
    const late = patch("A");
    await Promise.all([patch("A"), patch("A")]);
    held.resolve(rejected());
    await expect(late).resolves.toEqual({ saved: true });
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/auth/refresh")),
    ).toHaveLength(1);
    for (const [, init] of fetchMock.mock.calls.slice(4)) {
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fresh");
    }
    expect(auth.snapshot().token).toBe("fresh");
  });

  it("clears credentials and account data only on a refused refresh", async () => {
    const auth = makeAuth();
    await auth.enter(auth.snapshot().session, response("A"));
    fetchMock
      .mockResolvedValueOnce(rejected())
      .mockResolvedValueOnce(Response.json({}, { status: 503 }));
    await expect(patch("A")).rejects.toMatchObject({ status: 503 });
    expect(auth.snapshot().token).toBe("A");
    expect(clearSessionCredentials).not.toHaveBeenCalled();
    expect(leaveAccount).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(rejected()).mockResolvedValueOnce(rejected());
    await expect(patch("A")).rejects.toMatchObject(cancelled);
    expect(clearSessionCredentials).toHaveBeenCalledOnce();
    expect(leaveAccount).toHaveBeenCalledOnce();
    expect(auth.snapshot().status).toBe("signed-out");
  });

  it("orders a sign-out behind an in-progress SecureStore write", async () => {
    const auth = makeAuth();
    await auth.enter(auth.snapshot().session, response("A"));
    const held = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    vi.mocked(persistSessionCredentials).mockImplementationOnce(async () => {
      started.resolve();
      await held.promise;
    });
    fetchMock
      .mockResolvedValueOnce(rejected())
      .mockResolvedValueOnce(Response.json(response("A", "fresh")));
    const save = patch("A");
    await started.promise;
    const leave = auth.leave(auth.snapshot().session);
    expect(clearSessionCredentials).not.toHaveBeenCalled();
    held.resolve();
    await expect(save).rejects.toMatchObject(cancelled);
    await leave;
    expect(auth.snapshot().status).toBe("signed-out");
    expect(clearSessionCredentials).toHaveBeenCalledOnce();
  });

  it("discards an old bootstrap after a new session has taken over", async () => {
    const auth = makeAuth();
    const held = Promise.withResolvers<Awaited<ReturnType<typeof readSessionCredentials>>>();
    vi.mocked(readSessionCredentials).mockReturnValueOnce(held.promise);
    const boot = auth.bootstrap();
    await Promise.resolve();
    await auth.enter(auth.snapshot().session, response("B"));
    held.resolve({ canRefresh: false, accessToken: null, refreshToken: null });
    await boot;
    expect(auth.snapshot().token).toBe("B");
    expect(clearSessionCredentials).not.toHaveBeenCalled();
  });
});
