import { describe, expect, it } from "vitest";
import {
  authResponseSchema,
  letterboxdConnectResponseSchema,
  meSchema,
  userResponseSchema,
} from "./auth";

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

const impersonation = {
  adminUserId: "admin-1",
  adminEmail: "admin@example.test",
  adminDisplayName: null,
};

describe("authResponseSchema", () => {
  it("accepts a current managed-session response", () => {
    const body = {
      user,
      token: "access",
      refreshToken: "refresh",
      sessionMode: "managed",
      needsDisplayName: false,
      impersonation,
    };
    expect(authResponseSchema.parse(body)).toEqual(body);
  });

  it("accepts a legacy response: no sessionMode, no refreshToken, no impersonation", () => {
    const parsed = authResponseSchema.parse({ user, token: "legacy", needsDisplayName: true });
    expect(parsed).toEqual({ user, token: "legacy", needsDisplayName: true, impersonation: null });
    expect("refreshToken" in parsed).toBe(false);
    expect("sessionMode" in parsed).toBe(false);
  });

  it("keeps a web managed response without a refresh token (it rides in a cookie)", () => {
    const parsed = authResponseSchema.parse({
      user,
      token: "access",
      sessionMode: "managed",
      needsDisplayName: false,
      impersonation: null,
    });
    expect(parsed.sessionMode).toBe("managed");
    expect(parsed.refreshToken).toBeUndefined();
  });

  it("drops fields it doesn't know instead of failing", () => {
    const parsed = authResponseSchema.parse({
      user: { ...user, futureField: 1 },
      token: "access",
      needsDisplayName: false,
      impersonation: null,
      futureTopLevel: true,
    });
    expect(parsed).not.toHaveProperty("futureTopLevel");
    expect(parsed.user).not.toHaveProperty("futureField");
  });

  it.each([
    ["null body", null],
    ["an array", []],
    ["missing token", { user, needsDisplayName: false }],
    ["empty token", { user, token: "", needsDisplayName: false }],
    ["numeric token", { user, token: 42, needsDisplayName: false }],
    ["unknown sessionMode", { user, token: "t", sessionMode: "v3", needsDisplayName: false }],
    ["empty refreshToken", { user, token: "t", refreshToken: "", needsDisplayName: false }],
    ["missing needsDisplayName", { user, token: "t" }],
    ["empty user id", { user: { ...user, id: "" }, token: "t", needsDisplayName: false }],
    ["user without id", { user: { ...user, id: undefined }, token: "t", needsDisplayName: false }],
    [
      "user without isAdmin",
      { user: { ...user, isAdmin: undefined }, token: "t", needsDisplayName: false },
    ],
    [
      "impersonation of the wrong shape",
      { user, token: "t", needsDisplayName: false, impersonation: { adminUserId: 1 } },
    ],
  ])("rejects %s", (_label, body) => {
    expect(authResponseSchema.safeParse(body).success).toBe(false);
  });
});

describe("meSchema (legacy /v1/auth/me)", () => {
  it("accepts the current shape", () => {
    expect(meSchema.parse({ user, impersonation })).toEqual({ user, impersonation });
  });

  it("reads a missing impersonation as null", () => {
    expect(meSchema.parse({ user })).toEqual({ user, impersonation: null });
  });

  it("rejects a body without a user", () => {
    expect(meSchema.safeParse({ impersonation: null }).success).toBe(false);
  });
});

describe("user responses", () => {
  it("parses PATCH /v1/users/me and the Letterboxd connect body", () => {
    expect(userResponseSchema.parse({ user })).toEqual({ user });
    expect(letterboxdConnectResponseSchema.parse({ user, filmCount: 12 })).toEqual({
      user,
      filmCount: 12,
    });
    expect(letterboxdConnectResponseSchema.safeParse({ user }).success).toBe(false);
  });
});
