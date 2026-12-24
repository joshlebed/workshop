import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  POKES_NOTICE_COPY,
  type PokesNoticeInput,
  pokesNoticeAsksServer,
  pokesNoticeDismissedValue,
  pokesNoticeHoldsOthers,
  pokesNoticeQueryKey,
  pokesNoticeShown,
  pokesNoticeState,
  readPokesNoticeDismissal,
  serializePokesNoticeDismissal,
} from "./pokesNotice";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** An account in the audience on a phone with notifications off. */
const due: PokesNoticeInput = {
  supported: true,
  signedIn: true,
  impersonating: false,
  dismissedHere: false,
  permission: "undetermined",
  answer: { status: "success", show: true },
};

describe("pokesNoticeState", () => {
  it("shows when the server and the device both say notifications are off", () => {
    expect(pokesNoticeState(due)).toBe("show");
    expect(pokesNoticeState({ ...due, permission: "denied" })).toBe("show");
  });

  it.each([
    ["the website or a build without push", { supported: false }],
    ["nobody signed in", { signedIn: false }],
    ["an admin looking at the account", { impersonating: true }],
    ["closed on this device", { dismissedHere: true }],
    ["notifications allowed (provisional reads as granted)", { permission: "granted" }],
    ["a permission the device cannot report", { permission: "unsupported" }],
    [
      "an account outside the audience, or dismissed",
      { answer: { status: "success", show: false } },
    ],
    ["a failed or missing endpoint", { answer: { status: "error" } }],
  ] as const)("hides for %s", (_name, change) => {
    expect(pokesNoticeState({ ...due, ...change } as PokesNoticeInput)).toBe("hidden");
  });

  it("is undecided, never shown, while either read is still out", () => {
    expect(pokesNoticeState({ ...due, permission: null })).toBe("pending");
    expect(pokesNoticeState({ ...due, answer: { status: "pending" } })).toBe("pending");
  });

  it("settles at once where it can never apply, so nothing else waits", () => {
    const loading = { permission: null, answer: { status: "pending" } } as const;
    expect(pokesNoticeState({ ...due, ...loading, supported: false })).toBe("hidden");
    expect(pokesNoticeState({ ...due, ...loading, signedIn: false })).toBe("hidden");
    expect(pokesNoticeState({ ...due, ...loading, impersonating: true })).toBe("hidden");
    expect(pokesNoticeState({ ...due, ...loading, dismissedHere: true })).toBe("hidden");
    // Notifications on: decided by the device alone, whatever the server would say.
    expect(pokesNoticeState({ ...due, permission: "granted", answer: { status: "pending" } })).toBe(
      "hidden",
    );
  });
});

describe("pokesNoticeHoldsOthers", () => {
  it("keeps the other announcements back while the notice is undecided or up", () => {
    expect(pokesNoticeHoldsOthers("pending", false)).toBe(true);
    expect(pokesNoticeHoldsOthers("show", false)).toBe(true);
    expect(pokesNoticeHoldsOthers("hidden", false)).toBe(false);
  });

  it("keeps them back for the rest of a session in which it was closed", () => {
    // Their close buttons sit where the notice's was: none may arrive under a second tap.
    expect(pokesNoticeHoldsOthers("hidden", true)).toBe(true);
  });
});

describe("pokesNoticeAsksServer", () => {
  const device = { ...due, answer: undefined };

  it("asks only from a device with notifications off", () => {
    expect(pokesNoticeAsksServer({ ...device, permission: "undetermined" })).toBe(true);
    expect(pokesNoticeAsksServer({ ...device, permission: "denied" })).toBe(true);
    expect(pokesNoticeAsksServer({ ...device, permission: "granted" })).toBe(false);
    expect(pokesNoticeAsksServer({ ...device, permission: "unsupported" })).toBe(false);
    expect(pokesNoticeAsksServer({ ...device, permission: null })).toBe(false);
  });

  it("never asks from the website, signed out, impersonating or after a close", () => {
    expect(pokesNoticeAsksServer({ ...device, supported: false })).toBe(false);
    expect(pokesNoticeAsksServer({ ...device, signedIn: false })).toBe(false);
    expect(pokesNoticeAsksServer({ ...device, impersonating: true })).toBe(false);
    expect(pokesNoticeAsksServer({ ...device, dismissedHere: true })).toBe(false);
  });
});

describe("pokesNoticeShown", () => {
  it("trusts only a literal show: true", () => {
    expect(pokesNoticeShown({ show: true })).toBe(true);
    for (const other of [
      { show: false },
      { show: "true" },
      { show: 1 },
      {},
      null,
      undefined,
      "x",
    ]) {
      expect(pokesNoticeShown(other)).toBe(false);
    }
  });
});

describe("the dismissal kept on the device", () => {
  const record = { userId: "u1", dismissedAt: "2026-12-24T18:00:00.000Z", stored: false };

  it("round-trips for its own account and is nothing to any other", () => {
    const raw = serializePokesNoticeDismissal(record);
    expect(readPokesNoticeDismissal(raw, "u1")).toEqual(record);
    expect(readPokesNoticeDismissal(raw, "u2")).toBeNull();
    expect(readPokesNoticeDismissal(raw, null)).toBeNull();
  });

  it("reads stored only when it says so", () => {
    const raw = serializePokesNoticeDismissal({ ...record, stored: true });
    expect(readPokesNoticeDismissal(raw, "u1")?.stored).toBe(true);
    expect(
      readPokesNoticeDismissal(JSON.stringify({ ...record, stored: "yes" }), "u1")?.stored,
    ).toBe(false);
  });

  it("ignores anything it did not write", () => {
    for (const raw of [null, "", "not json", "null", "[]", '"u1"', '{"userId":"u1"}']) {
      expect(readPokesNoticeDismissal(raw, "u1")).toBeNull();
    }
  });

  it("stores the time of the close under the flag", () => {
    expect(pokesNoticeDismissedValue(new Date("2026-12-24T18:00:00.000Z"))).toEqual({
      dismissedAt: "2026-12-24T18:00:00.000Z",
    });
  });

  it("caches the server's answer per account", () => {
    expect(pokesNoticeQueryKey("u1")).not.toEqual(pokesNoticeQueryKey("u2"));
  });
});

describe("the notice is information only", () => {
  const hook = source("../hooks/usePokesNotice.ts");
  const component = source("../components/PokesNotice.tsx");

  it("says the one thing, in one sentence", () => {
    expect(POKES_NOTICE_COPY.body).toBe(
      "You can now send pokes and challenges without turning on notifications.",
    );
  });

  it("never asks for the permission, registers a device or opens Settings", () => {
    for (const text of [hook, component]) {
      expect(text).not.toMatch(/requestPermissionAndToken|ensurePushRegistered|pushRegistration/);
      expect(text).not.toMatch(/openSettings|Linking/);
    }
    // The read it does make is the one that cannot prompt.
    expect(hook).toContain("getPermissionStatus()");
  });

  it("has a close button and no other control", () => {
    expect(component.match(/<IconButton/g)).toHaveLength(1);
    expect(component).not.toMatch(/<Button|Pressable|onPress=\{(?!onDismiss)/);
    expect(component).toContain("accessibilityLabel={POKES_NOTICE_COPY.dismissLabel}");
    // At least the 44pt target the app's accessibility brief asks for.
    expect(component).toMatch(/dismiss: \{ width: 44, height: 44 \}/);
  });

  it("hides on the tap, before any request", () => {
    const dismiss = hook.slice(hook.indexOf("const dismiss = useCallback"));
    expect(dismiss.indexOf("deviceCacheSet(")).toBeGreaterThan(-1);
    expect(dismiss.indexOf("deviceCacheSet(")).toBeLessThan(dismiss.indexOf("void store("));
  });

  it("is closed for every mounted home at once", () => {
    // The website can hold two homes; state kept per component would leave
    // the notice on the covered one.
    expect(hook).toContain("useSyncExternalStore(subscribe, readWrites, readWrites)");
    expect(hook).not.toMatch(/useState<string \| null>|useRef\(/);
  });

  it("stays off every send path", () => {
    for (const path of ["../hooks/usePokeSender.tsx", "./nudges.ts", "./pendingNudges.ts"]) {
      expect(source(path)).not.toMatch(/pokesNotice|PokesNotice/);
    }
  });

  it("leaves the device with the account", () => {
    expect(source("../../hooks/useAuth.tsx")).toContain(
      "deviceCacheRemove(POKES_NOTICE_DISMISSED_KEY)",
    );
  });
});
