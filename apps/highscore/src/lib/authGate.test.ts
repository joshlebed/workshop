import { describe, expect, it } from "vitest";
import { signedInAuthScreenAction } from "./authGate";

describe("signedInAuthScreenAction", () => {
  it("resolves the pending link on the first arrival after signing in", () => {
    expect(signedInAuthScreenAction({ onAuthScreen: true, alreadyResolved: false })).toBe(
      "resolve",
    );
  });

  it("sends a signed-in account home from a stale sign-in screen reached with Back", () => {
    expect(signedInAuthScreenAction({ onAuthScreen: true, alreadyResolved: true })).toBe("home");
  });

  it("leaves the screen alone while a share is being routed away from it", () => {
    expect(
      signedInAuthScreenAction({ onAuthScreen: true, alreadyResolved: true, shareRouted: true }),
    ).toBe("none");
    // A share never stops the first resolve (the resolver itself yields to it).
    expect(
      signedInAuthScreenAction({ onAuthScreen: true, alreadyResolved: false, shareRouted: true }),
    ).toBe("resolve");
  });

  it("does nothing elsewhere", () => {
    expect(signedInAuthScreenAction({ onAuthScreen: false, alreadyResolved: true })).toBe("none");
    expect(signedInAuthScreenAction({ onAuthScreen: false, alreadyResolved: false })).toBe("none");
  });
});
