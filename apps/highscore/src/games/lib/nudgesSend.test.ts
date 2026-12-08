// Send-path rules added for the pre-ship pass: what a failed push setup says,
// the double-tap guard, and which cached lists a send leaves stale.
import { describe, expect, it } from "vitest";
import {
  createSendGuard,
  gamesDaysStaleAfterSend,
  IMPERSONATING_POKE_MESSAGE,
  POKE_SEND_FAILED_MESSAGE,
  pokeBlockedMessage,
  pokePushBlockReason,
} from "./nudges";

describe("pokePushBlockReason", () => {
  const ios = { os: "ios", pushSupported: true };
  it("a push build that could not get a token gets the generic error, never 'update'", () => {
    expect(pokePushBlockReason("failed", ios)).toBe("failed");
    expect(pokePushBlockReason("unsupported", ios)).toBe("failed");
    expect(pokeBlockedMessage(pokePushBlockReason("failed", ios))).toBe(POKE_SEND_FAILED_MESSAGE);
    expect(pokeBlockedMessage("failed")).not.toMatch(/App Store/);
  });

  it("only a build without push is told to update; web is told to get the app", () => {
    expect(pokePushBlockReason("unsupported", { os: "ios", pushSupported: false })).toBe(
      "outdated",
    );
    expect(pokePushBlockReason("unsupported", { os: "web", pushSupported: false })).toBe(
      "unsupported",
    );
  });

  it("keeps the OS's answers and impersonation as they are", () => {
    expect(pokePushBlockReason("denied", ios)).toBe("denied");
    expect(pokePushBlockReason("dismissed", ios)).toBe("dismissed");
    expect(pokeBlockedMessage(pokePushBlockReason("impersonating", ios))).toBe(
      IMPERSONATING_POKE_MESSAGE,
    );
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
