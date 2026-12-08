import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import {
  PENDING_CHALLENGE_LINK_TOKEN_KEY,
  PENDING_FRIEND_INVITE_TOKEN_KEY,
  PENDING_GAME_SHARE_TOKEN_KEY,
} from "../games/lib/inviteStash";
import { forgetPendingPlay, getPendingPlay, setPendingPlay } from "../games/lib/pendingPlay";
import { type AccountDeviceState, forgetAccountData } from "./accountData";
import {
  launchPromptSession,
  resetLaunchPromptSession,
  updateLaunchPromptSession,
} from "./pokesLaunchPrompt";

function device(over: Partial<AccountDeviceState> = {}) {
  return {
    clearDeviceCaches: vi.fn(),
    forgetPendingPlay: vi.fn(),
    resetLaunchPromptSession: vi.fn(),
    removeItem: vi.fn(async () => {}),
    ...over,
  };
}

describe("forgetAccountData", () => {
  it("drops every cached query, so the next account starts from the server", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["games", "mine", "2026-12-08"], { games: ["the last account's"] });
    queryClient.setQueryData(["users", "flags"], { flags: { "push.pokes-launch-prompt": {} } });
    queryClient.setQueryData(["inbox"], { items: [{ id: "x" }] });
    const d = device();

    await forgetAccountData(queryClient, d);

    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(queryClient.getQueryData(["users", "flags"])).toBeUndefined();
    expect(d.clearDeviceCaches).toHaveBeenCalledOnce();
  });

  it("clears the pending play, the launch prompt's session and every pending-link stash", async () => {
    const removeItem = vi.fn(async (_key: string) => {});
    const d = device({ removeItem });
    await forgetAccountData(new QueryClient(), d);
    expect(d.forgetPendingPlay).toHaveBeenCalledOnce();
    expect(d.resetLaunchPromptSession).toHaveBeenCalledOnce();
    expect(removeItem.mock.calls.map(([k]) => k).sort()).toEqual(
      [
        PENDING_CHALLENGE_LINK_TOKEN_KEY,
        PENDING_FRIEND_INVITE_TOKEN_KEY,
        PENDING_GAME_SHARE_TOKEN_KEY,
      ].sort(),
    );
  });

  it("with the real module state: the next account sees none of it", async () => {
    setPendingPlay({ itemId: "g1", periodKey: "2026-12-08", scope: "games" });
    updateLaunchPromptSession({ scorePosted: true, launchShown: true, heldThisFocus: true });
    await forgetAccountData(
      new QueryClient(),
      device({ forgetPendingPlay, resetLaunchPromptSession }),
    );
    expect(getPendingPlay()).toBeNull();
    expect(launchPromptSession()).toEqual({
      scorePosted: false,
      launchShown: false,
      permissionUnavailable: false,
      heldThisFocus: false,
    });
  });

  it("one failing step leaves none of the others behind", async () => {
    const d = device({
      clearDeviceCaches: vi.fn(() => {
        throw new Error("cache");
      }),
      removeItem: vi.fn(async (key: string) => {
        if (key === PENDING_FRIEND_INVITE_TOKEN_KEY) throw new Error("storage");
      }),
    });
    await expect(forgetAccountData(new QueryClient(), d)).resolves.toBeUndefined();
    expect(d.forgetPendingPlay).toHaveBeenCalledOnce();
    expect(d.resetLaunchPromptSession).toHaveBeenCalledOnce();
    expect(d.removeItem).toHaveBeenCalledTimes(3);
  });
});

describe("useAuth's ways out of an account", () => {
  it("all go through leaveAccount (sign-out, deletion, a refused refresh)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../hooks/useAuth.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/const leaveAccount = useCallback\(\s*\(\) => forgetAccountData\(/);
    const signOut = src.slice(src.indexOf("const signOut"), src.indexOf("const deleteAccount"));
    const deletion = src.slice(
      src.indexOf("const deleteAccount"),
      src.indexOf("const updateProfile"),
    );
    const refused = src.slice(
      src.indexOf("hasApiStatus(error, 401)"),
      src.indexOf("registerSessionRefreshHandler(refreshAccessToken)"),
    );
    for (const path of [signOut, deletion, refused]) expect(path).toContain("await leaveAccount()");
  });
});
