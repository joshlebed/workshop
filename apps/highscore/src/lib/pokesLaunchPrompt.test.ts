import { USER_FLAG_KEYS } from "@workshop/shared/constants";
import { describe, expect, it } from "vitest";
import {
  dismissChoice,
  type LaunchPromptInput,
  launchPromptFlagValue,
  launchPromptMayStart,
  launchPromptVariant,
  planLaunchPrompt,
} from "./pokesLaunchPrompt";

const NOW = new Date("2026-12-08T15:00:00.000Z");
const TWO_DAYS_AGO = "2026-12-06T15:00:00.000Z";

function input(over: Partial<LaunchPromptInput> = {}): LaunchPromptInput {
  return {
    pokesV2: true,
    os: "ios",
    pushSupported: true,
    impersonating: false,
    flags: {},
    accountCreatedAt: TWO_DAYS_AGO,
    now: NOW,
    scorePostedThisSession: false,
    ...over,
  };
}

describe("planLaunchPrompt", () => {
  it("shows for a v2 iOS viewer with push, a day-old account and no flag", () => {
    expect(planLaunchPrompt(input())).toBe("show");
  });

  it("never for a viewer without v2 (everyone else keeps today's app)", () => {
    expect(planLaunchPrompt(input({ pokesV2: false }))).toBe("none");
  });

  it("is iOS only and needs a binary with push", () => {
    expect(planLaunchPrompt(input({ os: "web" }))).toBe("none");
    expect(planLaunchPrompt(input({ os: "android" }))).toBe("none");
    expect(planLaunchPrompt(input({ pushSupported: false }))).toBe("none");
  });

  it("never while impersonating, and writes nothing then", () => {
    expect(planLaunchPrompt(input({ impersonating: true }))).toBe("none");
    expect(
      planLaunchPrompt(input({ impersonating: true, accountCreatedAt: NOW.toISOString() })),
    ).toBe("none");
  });

  it("waits while flags load", () => {
    expect(planLaunchPrompt(input({ flags: undefined }))).toBe("wait");
  });

  it.each(["turn_on", "not_now", "seen", "skipped"] as const)(
    "is once per account: a %s answer ends it",
    (choice) => {
      const flags = { [USER_FLAG_KEYS.pokesLaunchPrompt]: launchPromptFlagValue(choice, NOW) };
      expect(planLaunchPrompt(input({ flags }))).toBe("none");
    },
  );

  it("skips (and so writes `skipped`) for an account under a day old", () => {
    const hourAgo = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();
    expect(planLaunchPrompt(input({ accountCreatedAt: hourAgo }))).toBe("skip");
    const justUnder = new Date(NOW.getTime() - 24 * 60 * 60 * 1000 + 1).toISOString();
    expect(planLaunchPrompt(input({ accountCreatedAt: justUnder }))).toBe("skip");
    const exactlyADay = new Date(NOW.getTime() - 24 * 60 * 60 * 1000).toISOString();
    expect(planLaunchPrompt(input({ accountCreatedAt: exactlyADay }))).toBe("show");
  });

  it("treats a missing or unreadable creation date as new", () => {
    expect(planLaunchPrompt(input({ accountCreatedAt: null }))).toBe("skip");
    expect(planLaunchPrompt(input({ accountCreatedAt: "garbage" }))).toBe("skip");
  });

  it("skips even when a score was posted this session (the flag still gets written)", () => {
    const hourAgo = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();
    expect(
      planLaunchPrompt(input({ accountCreatedAt: hourAgo, scorePostedThisSession: true })),
    ).toBe("skip");
  });

  it("waits for a later launch once a score was posted this session", () => {
    expect(planLaunchPrompt(input({ scorePostedThisSession: true }))).toBe("none");
  });

  it("ignores other flags", () => {
    const flags = { [USER_FLAG_KEYS.shareSheetAnnouncement]: { onboardedAt: NOW.toISOString() } };
    expect(planLaunchPrompt(input({ flags }))).toBe("show");
  });
});

describe("launchPromptVariant", () => {
  it("asks when iOS never asked, sends to Settings when denied, notes when on", () => {
    expect(launchPromptVariant("undetermined")).toBe("ask");
    expect(launchPromptVariant("denied")).toBe("settings");
    expect(launchPromptVariant("granted")).toBe("note");
    expect(launchPromptVariant("unsupported")).toBeNull();
  });
});

describe("dismissChoice", () => {
  it("records a backdrop close as an answer", () => {
    expect(dismissChoice("ask")).toBe("not_now");
    expect(dismissChoice("settings")).toBe("not_now");
    expect(dismissChoice("note")).toBe("seen");
  });
});

describe("launchPromptFlagValue", () => {
  it("is the shape the flag documents", () => {
    expect(launchPromptFlagValue("skipped", NOW)).toEqual({
      choice: "skipped",
      at: "2026-12-08T15:00:00.000Z",
    });
  });
});

describe("launchPromptMayStart", () => {
  it("starts once per focus for the signed-in account", () => {
    expect(launchPromptMayStart({ focused: true, startedFor: null, userId: "fay" })).toBe(true);
    expect(launchPromptMayStart({ focused: true, startedFor: "fay", userId: "fay" })).toBe(false);
  });

  it("starts again for another account signed into the same session", () => {
    // Fay answered it, signed out, and Gus signed in without a relaunch: the
    // home stayed mounted, and Gus must still be asked.
    expect(launchPromptMayStart({ focused: true, startedFor: "fay", userId: "gus" })).toBe(true);
  });

  it("never starts unfocused or signed out", () => {
    expect(launchPromptMayStart({ focused: false, startedFor: null, userId: "gus" })).toBe(false);
    expect(launchPromptMayStart({ focused: true, startedFor: null, userId: null })).toBe(false);
  });
});
