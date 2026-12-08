import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => ({
  supported: true,
  permission: "undetermined" as string,
  request: { status: "granted", token: "ExponentPushToken[abc]" as string | null },
}));
const api = vi.hoisted(() => ({
  registerPushToken: vi.fn(async () => {}),
  deletePushToken: vi.fn(async () => {}),
  fetchNotificationPrefs: vi.fn(async () => ({ playReminderHour: null, suggestedHour: 11 })),
  saveNotificationPrefs: vi.fn(async () => ({ playReminderEnabled: true })),
}));
const os = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../api/notifications", () => api);
vi.mock("../api/telemetry", () => ({ reportPushPrompt: vi.fn(async () => {}) }));
vi.mock("./pushNotifications", () => ({
  isPushSupported: () => push.supported,
  getPermissionStatus: async () => push.permission,
  requestPermissionAndToken: async () => {
    os.request();
    return push.request;
  },
  getPushToken: async () => push.request.token,
  pushPlatform: "ios",
}));

import {
  enablePlayReminder,
  ensurePushRegistered,
  registerPushTokenIfGranted,
  setPushRegistrationPaused,
} from "./pushRegistration";

beforeEach(() => {
  push.supported = true;
  push.permission = "undetermined";
  push.request = { status: "granted", token: "ExponentPushToken[abc]" };
  api.registerPushToken.mockClear();
  os.request.mockClear();
  setPushRegistrationPaused(false);
});

describe("ensurePushRegistered", () => {
  it("posts the token and is ready", async () => {
    expect(await ensurePushRegistered("t", "u1", "poke")).toBe("ready");
    expect(api.registerPushToken).toHaveBeenCalledOnce();
  });

  it("granted but no token minted is a failure, not an outdated build", async () => {
    push.request = { status: "granted", token: null };
    expect(await ensurePushRegistered("t", "u1", "poke")).toBe("failed");
  });

  it("a push build whose permission call fails is a failure too", async () => {
    push.request = { status: "unsupported", token: null };
    expect(await ensurePushRegistered("t", "u1", "poke")).toBe("failed");
  });

  it("a build without push is unsupported", async () => {
    push.supported = false;
    expect(await ensurePushRegistered("t", "u1", "poke")).toBe("unsupported");
  });

  it("rejects when the token post fails, so the caller can say so", async () => {
    api.registerPushToken.mockRejectedValueOnce(new Error("offline"));
    await expect(ensurePushRegistered("t", "u1", "poke")).rejects.toThrow("offline");
  });
});

describe("while impersonating", () => {
  beforeEach(() => setPushRegistrationPaused(true));

  it("never asks the OS or posts a token for the viewed account", async () => {
    expect(await ensurePushRegistered("t", "viewed", "settings")).toBe("impersonating");
    expect(await enablePlayReminder("t", "viewed", "settings")).toEqual({
      ok: false,
      status: "unsupported",
    });
    await registerPushTokenIfGranted("t", "viewed");
    expect(os.request).not.toHaveBeenCalled();
    expect(api.registerPushToken).not.toHaveBeenCalled();
  });

  it("registers again once the impersonation stops", async () => {
    setPushRegistrationPaused(false);
    expect(await ensurePushRegistered("t", "admin", "poke")).toBe("ready");
    expect(api.registerPushToken).toHaveBeenCalledOnce();
  });
});
