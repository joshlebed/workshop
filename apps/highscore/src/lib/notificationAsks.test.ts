import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  flagTime,
  NOTIFICATION_ASK_QUIET_MS,
  noteNotificationAskShown,
  notificationAskShownThisSession,
  resetNotificationAsksForTest,
  withinAskQuietWindow,
} from "./notificationAsks";

afterEach(resetNotificationAsksForTest);

describe("one notification ask at a time", () => {
  it("remembers for the session that an ask was shown", () => {
    expect(notificationAskShownThisSession()).toBe(false);
    noteNotificationAskShown();
    expect(notificationAskShownThisSession()).toBe(true);
  });

  it("reads the newest time a flag carries, and nothing from junk", () => {
    const older = "2026-12-20T10:00:00.000Z";
    const newer = "2026-12-23T10:00:00.000Z";
    expect(flagTime({ at: older, lastShownAt: newer }, ["at", "lastShownAt"])).toBe(
      Date.parse(newer),
    );
    expect(flagTime({ at: older }, ["at", "lastShownAt"])).toBe(Date.parse(older));
    expect(flagTime({ at: "soon" }, ["at"])).toBeNull();
    expect(flagTime("x", ["at"])).toBeNull();
    expect(flagTime(undefined, ["at"])).toBeNull();
  });

  it("keeps a day between two asks", () => {
    const now = Date.parse("2026-12-24T18:00:00Z");
    expect(withinAskQuietWindow(null, now)).toBe(false);
    expect(withinAskQuietWindow(now - 1000, now)).toBe(true);
    expect(withinAskQuietWindow(now - NOTIFICATION_ASK_QUIET_MS, now)).toBe(false);
  });

  it("is checked and recorded by both asks", () => {
    const read = (...path: string[]) => readFileSync(join(__dirname, ...path), "utf8");
    for (const src of [
      read("..", "components", "PlayReminderPrompt.tsx"),
      read("..", "games", "components", "PokeAlertsInvite.tsx"),
    ]) {
      expect(src).toContain("notificationAskShownThisSession()");
      expect(src).toContain("noteNotificationAskShown()");
    }
    expect(read("..", "components", "PlayReminderPrompt.tsx")).toContain(
      "withinAskQuietWindow(invite.lastAt",
    );
  });
});
