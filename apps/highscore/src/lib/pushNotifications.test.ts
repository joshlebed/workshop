import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Any ESM load of the package fails the test outright.
vi.mock("expo-notifications", () => {
  throw new Error("expo-notifications must not be loaded on web");
});
vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { eas: { projectId: "p" } } } },
}));
vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

import {
  createPushNotifications,
  getPermissionStatus,
  isPushSupported,
  notificationPath,
  type PushEnv,
  requestPermissionAndToken,
} from "./pushNotifications";

type Mod = ReturnType<PushEnv["load"]>;

function fakeModule(permission: { granted: boolean; status: string }) {
  return {
    setNotificationHandler: vi.fn(),
    getPermissionsAsync: vi.fn(async () => permission),
    requestPermissionsAsync: vi.fn(async () => ({ granted: true, status: "granted" })),
    getExpoPushTokenAsync: vi.fn(async () => ({ type: "expo", data: "ExponentPushToken[abc]" })),
    addNotificationResponseReceivedListener: vi.fn(() => ({ remove: vi.fn() })),
    getLastNotificationResponseAsync: vi.fn(async () => null),
    getPresentedNotificationsAsync: vi.fn(async () => [
      { request: { identifier: "a", content: { data: { kind: "nudge", gameId: "g1" } } } },
      { request: { identifier: "b", content: { data: null } } },
      { request: { content: { data: { kind: "nudge" } } } },
    ]),
    dismissNotificationAsync: vi.fn(async () => {}),
  } as unknown as Mod;
}

function env(load: () => Mod, os = "ios"): PushEnv {
  return { os, projectId: "proj", load };
}

describe("platform gate", () => {
  it("never loads expo-notifications on web, and every call is a no-op", async () => {
    const load = vi.fn(() => fakeModule({ granted: true, status: "granted" }));
    const push = createPushNotifications(env(load, "web"));
    expect(push.isPushSupported()).toBe(false);
    expect(await push.getPermissionStatus()).toBe("unsupported");
    expect(await push.requestPermissionAndToken()).toEqual({ status: "unsupported", token: null });
    expect(await push.getPushToken()).toBeNull();
    push.addResponseListener(() => {})();
    expect(await push.getPresentedNotifications()).toEqual([]);
    await push.dismissNotifications(["a"]);
    expect(load).not.toHaveBeenCalled();
  });

  it.each(["ios", "android"])("supports %s", (os) => {
    const load = vi.fn(() => fakeModule({ granted: true, status: "granted" }));
    expect(createPushNotifications(env(load, os)).isPushSupported()).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("treats a throwing require as unsupported, and tries only once", async () => {
    const load = vi.fn(() => {
      throw new Error("Cannot find native module 'ExpoPushTokenManager'");
    });
    const push = createPushNotifications(env(load));
    expect(push.isPushSupported()).toBe(false);
    expect(await push.getPermissionStatus()).toBe("unsupported");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("loads lazily, sets the foreground handler, mints a token", async () => {
    const m = fakeModule({ granted: false, status: "undetermined" });
    const load = vi.fn(() => m);
    const push = createPushNotifications(env(load));
    expect(load).not.toHaveBeenCalled();
    expect(await push.getPermissionStatus()).toBe("undetermined");
    expect(m.setNotificationHandler).toHaveBeenCalledTimes(1);
    expect(await push.requestPermissionAndToken()).toEqual({
      status: "granted",
      token: "ExponentPushToken[abc]",
    });
    expect(m.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: "proj" });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("getPushToken is null until permission is granted", async () => {
    const push = createPushNotifications(
      env(() => fakeModule({ granted: false, status: "denied" })),
    );
    expect(await push.getPermissionStatus()).toBe("denied");
    expect(await push.getPushToken()).toBeNull();
  });
});

describe("tapped notifications", () => {
  it("opens a challenge from another day on the viewer's today, a poke on its own (C5)", async () => {
    const m = fakeModule({ granted: true, status: "granted" });
    const tap = (id: string, data: Record<string, unknown>) => ({
      notification: { request: { identifier: id, content: { data } } },
    });
    let listener: ((r: unknown) => void) | null = null;
    (
      m.addNotificationResponseReceivedListener as unknown as ReturnType<typeof vi.fn>
    ).mockImplementation((fn: (r: unknown) => void) => {
      listener = fn;
      return { remove: vi.fn() };
    });
    const push = createPushNotifications({
      ...env(() => m),
      today: () => "2026-12-08",
    });
    const urls: (string | null)[] = [];
    push.addResponseListener((url) => urls.push(url));
    await Promise.resolve();
    const deliver = listener as unknown as (r: unknown) => void;
    deliver(
      tap("c1", {
        kind: "challenge",
        periodKey: "2026-12-09",
        url: "highscore:///games/g1?date=2026-12-09",
      }),
    );
    deliver(
      tap("n1", {
        kind: "nudge",
        periodKey: "2026-12-07",
        url: "highscore:///games/g1?date=2026-12-07",
      }),
    );
    expect(urls).toEqual([
      "highscore:///games/g1?date=2026-12-08",
      "highscore:///games/g1?date=2026-12-07",
    ]);
  });
});

describe("delivered notifications", () => {
  it("lists presented notifications with their data, dropping ones without an id", async () => {
    const push = createPushNotifications(
      env(() => fakeModule({ granted: true, status: "granted" })),
    );
    expect(await push.getPresentedNotifications()).toEqual([
      { id: "a", data: { kind: "nudge", gameId: "g1" } },
      { id: "b", data: null },
    ]);
  });

  it("dismisses each id and never throws, even when the module does", async () => {
    const m = fakeModule({ granted: true, status: "granted" });
    (m.dismissNotificationAsync as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      (id: string) => {
        if (id === "boom") throw new Error("sync throw");
        return Promise.reject(new Error("async reject"));
      },
    );
    const push = createPushNotifications(env(() => m));
    await expect(push.dismissNotifications(["boom", "x"])).resolves.toBeUndefined();
    expect(m.dismissNotificationAsync).toHaveBeenCalledTimes(2);
  });

  it("returns an empty list when listing fails", async () => {
    const m = fakeModule({ granted: true, status: "granted" });
    (m.getPresentedNotificationsAsync as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("nope"),
    );
    const push = createPushNotifications(env(() => m));
    expect(await push.getPresentedNotifications()).toEqual([]);
  });
});

describe("the app instance on web", () => {
  it("is unsupported and never throws", async () => {
    expect(isPushSupported()).toBe(false);
    expect(await getPermissionStatus()).toBe("unsupported");
    expect((await requestPermissionAndToken()).status).toBe("unsupported");
  });
});

describe("source guard", () => {
  const appRoot = join(__dirname, "..", "..");
  const self = join(__dirname, "pushNotifications.ts");

  it("requires expo-notifications only inside the lazy loader, never at module scope", () => {
    const src = readFileSync(self, "utf8");
    expect(src).not.toMatch(/^import(?!\s+type)[^;]*from\s+"expo-notifications"/m);
    // Only the type-level `typeof import(...)` is allowed — no runtime import().
    expect(src).not.toMatch(/(?<!typeof )import\("expo-notifications"\)/);
    const requires = src.match(/require\("expo-notifications"\)/g) ?? [];
    expect(requires).toHaveLength(1);
    const loader =
      /function loadExpoNotifications\(\)[^{]*\{\s*return require\("expo-notifications"\)/;
    expect(src).toMatch(loader);
  });

  it("no other HighScore module references expo-notifications", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name.startsWith(".")) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".test.ts") && p !== self) {
          if (readFileSync(p, "utf8").includes("expo-notifications")) {
            offenders.push(relative(appRoot, p));
          }
        }
      }
    };
    walk(join(appRoot, "src"));
    walk(join(appRoot, "app"));
    expect(offenders).toEqual([]);
  });
});

describe("notificationPath", () => {
  it("maps HighScore links to routes and everything else to home", () => {
    expect(notificationPath("highscore:///")).toBe("/");
    expect(notificationPath("highscore:///games/abc")).toBe("/games/abc");
    expect(notificationPath("workshop:///games")).toBe("/");
    expect(notificationPath(null)).toBe("/");
    expect(notificationPath("highscore://")).toBe("/");
  });
});
