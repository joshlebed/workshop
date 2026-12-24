// Send-path rules: the double-tap guard, which cached lists a send leaves
// stale, and that nothing on the send path asks about notifications.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createSendGuard,
  gamesDaysStaleAfterSend,
  nudgeRefusalMessage,
  OUT_OF_POKES_MESSAGE,
  POKE_SEND_FAILED_MESSAGE,
} from "./nudges";

// The sender's own notifications never hold a send (the "Pokes go both ways"
// gate was removed in Dec 2026). The hook has no renderer test, so this pins
// its source: nothing push-related may be imported or read on the send path.
describe("the send path never touches notifications", () => {
  // Code only: the comments are allowed to say what is not here.
  const read = (file: string) =>
    readFileSync(join(__dirname, file), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
  const sender = read("../hooks/usePokeSender.tsx");
  const menu = read("../components/ChallengeMenuSheet.tsx");

  it("imports no push module, permission read or registration", () => {
    for (const source of [sender, menu]) {
      expect(source).not.toMatch(
        /pushNotifications|pushRegistration|PlayReminder|PokeAlertsInvite/,
      );
      expect(source).not.toMatch(/getPermissionStatus|ensurePushRegistered|isPushSupported/);
      expect(source).not.toMatch(/openSettings/);
    }
  });

  it("does not read the allowance's canSend, which older servers and caches may say is false", () => {
    for (const source of [sender, menu, read("./pendingNudges.ts"), read("./nudges.ts")]) {
      expect(source).not.toMatch(/canSend/);
    }
  });

  it("words a retired sender_unreachable refusal as a plain failure, never an ask", () => {
    const stale = "Turn on notifications to poke friends.";
    expect(nudgeRefusalMessage("sender_unreachable", stale)).toBe(POKE_SEND_FAILED_MESSAGE);
    expect(nudgeRefusalMessage("daily_limit", stale)).toBe(OUT_OF_POKES_MESSAGE);
    expect(nudgeRefusalMessage(null, "Network request failed")).toBe("Network request failed");
  });
});

describe("createSendGuard", () => {
  it("a second tap while the first is out does not run", async () => {
    const guard = createSendGuard();
    let release!: () => void;
    let calls = 0;
    const task = () => {
      calls += 1;
      return new Promise<void>((r) => {
        release = r;
      });
    };
    expect(guard.run("g1:u1", task)).toBe(true);
    expect(guard.run("g1:u1", task)).toBe(false);
    expect(calls).toBe(1);
    // Another friend is not held up.
    expect(guard.run("g1:u2", async () => {})).toBe(true);
    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(guard.busy("g1:u1")).toBe(false);
    expect(guard.run("g1:u1", async () => {})).toBe(true);
  });

  it("frees the key when the send fails", async () => {
    const guard = createSendGuard();
    guard.run("k", async () => {
      throw new Error("nope");
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(guard.busy("k")).toBe(false);
  });
});

describe("gamesDaysStaleAfterSend", () => {
  it("a send from another day's board refreshes today's list (the home's allowance)", () => {
    expect(gamesDaysStaleAfterSend("2026-12-07", "2026-12-08")).toEqual(["2026-12-08"]);
  });
  it("a send on today is written from the answer, no extra read", () => {
    expect(gamesDaysStaleAfterSend("2026-12-08", "2026-12-08")).toEqual([]);
  });
});
