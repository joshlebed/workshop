import { describe, expect, it } from "vitest";
import { mergePokeAlertsInviteFlag, pokeAlertsInviteProgress } from "./userFlags";

const seen = (shown: number, lastShownAt = "2026-12-24T10:00:00.000Z") => ({ shown, lastShownAt });
const answer = (
  choice: "turn_on" | "dismissed",
  shown: number,
  at = "2026-12-24T10:00:05.000Z",
) => ({
  shown,
  choice,
  at,
});

describe("pokeAlertsInviteProgress", () => {
  it("reads a missing, seen, answered and unreadable value", () => {
    expect(pokeAlertsInviteProgress(undefined)).toEqual({ answered: false, shown: 0 });
    expect(pokeAlertsInviteProgress(seen(2))).toEqual({ answered: false, shown: 2 });
    expect(pokeAlertsInviteProgress(answer("dismissed", 1))).toEqual({ answered: true, shown: 1 });
    expect(pokeAlertsInviteProgress({ shown: "many", choice: null })).toEqual({
      answered: false,
      shown: 0,
    });
    // Not an object: someone wrote it, so nobody is asked again.
    expect(pokeAlertsInviteProgress("yes")).toEqual({ answered: true, shown: 0 });
    expect(pokeAlertsInviteProgress(null)).toEqual({ answered: true, shown: 0 });
  });
});

describe("mergePokeAlertsInviteFlag", () => {
  it("stores the first write as it is", () => {
    expect(mergePokeAlertsInviteFlag(undefined, seen(1))).toEqual(seen(1));
    expect(mergePokeAlertsInviteFlag(undefined, answer("dismissed", 1))).toEqual(
      answer("dismissed", 1),
    );
  });

  it("keeps an answer when the card's seen write arrives after it", () => {
    // The X was quick: the answer reached the server before the seen write did.
    expect(mergePokeAlertsInviteFlag(answer("dismissed", 1), seen(1))).toEqual(
      answer("dismissed", 1),
    );
    expect(mergePokeAlertsInviteFlag(answer("turn_on", 1), seen(1))).toEqual(answer("turn_on", 1));
  });

  it("keeps an answer against a device that read the flag before it", () => {
    // Device B still held "seen once" when A dismissed on its third visit.
    expect(mergePokeAlertsInviteFlag(answer("dismissed", 3), seen(2))).toEqual(
      answer("dismissed", 3),
    );
    // B had counted further than A knew: the answer stays, the higher count too.
    expect(mergePokeAlertsInviteFlag(answer("dismissed", 1), seen(3))).toEqual(
      answer("dismissed", 3),
    );
  });

  it("never lowers the seen count", () => {
    expect(mergePokeAlertsInviteFlag(seen(2), seen(1, "2026-12-24T11:00:00.000Z"))).toEqual(
      seen(2, "2026-12-24T11:00:00.000Z"),
    );
    expect(mergePokeAlertsInviteFlag(seen(2), answer("dismissed", 0))).toEqual(
      answer("dismissed", 2),
    );
    expect(mergePokeAlertsInviteFlag(seen(1), seen(2))).toEqual(seen(2));
  });

  it("takes an answer over what was only seen, and a newer answer over an older one", () => {
    expect(mergePokeAlertsInviteFlag(seen(1), answer("turn_on", 1))).toEqual(answer("turn_on", 1));
    expect(mergePokeAlertsInviteFlag(answer("dismissed", 1), answer("turn_on", 1))).toEqual(
      answer("turn_on", 1),
    );
  });

  it("leaves a value it cannot read alone unless an answer replaces it", () => {
    expect(mergePokeAlertsInviteFlag("yes", seen(1))).toBe("yes");
    expect(mergePokeAlertsInviteFlag("yes", answer("dismissed", 1))).toEqual(
      answer("dismissed", 1),
    );
    expect(mergePokeAlertsInviteFlag(seen(2), null)).toBeNull();
  });
});
