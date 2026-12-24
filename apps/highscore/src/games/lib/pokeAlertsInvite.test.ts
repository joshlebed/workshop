import { readFileSync } from "node:fs";
import { join } from "node:path";
import { USER_FLAG_KEYS } from "@workshop/shared/constants";
import { mergePokeAlertsInviteFlag } from "@workshop/shared/userFlags";
import { describe, expect, it } from "vitest";
import { NOTIFICATION_ASK_QUIET_MS } from "../../lib/notificationAsks";
import {
  flagsReadForVisit,
  hasUnseenNudge,
  POKE_ALERTS_INVITE_COPY,
  POKE_ALERTS_INVITE_MAX_VISITS,
  type PokeAlertsInviteInput,
  pokeAlertsInviteAnswered,
  pokeAlertsInviteDue,
  pokeAlertsInviteSeen,
  readPokeAlertsInviteFlag,
} from "./pokeAlertsInvite";

const NOW = new Date("2026-12-24T18:00:00Z");

/** A player the card is for: never asked, pokes on, just found a new poke. */
function input(over: Partial<PokeAlertsInviteInput> = {}): PokeAlertsInviteInput {
  return {
    signedIn: true,
    impersonating: false,
    pushSupported: true,
    permission: "undetermined",
    pokesEnabled: null,
    flags: {},
    inviteFlag: undefined,
    playReminderFlag: undefined,
    unseenNudge: true,
    otherAskThisSession: false,
    now: NOW,
    ...over,
  };
}

describe("when the inbox offers notifications", () => {
  it("shows for a player iOS has never asked who just found a poke", () => {
    expect(pokeAlertsInviteDue(input())).toBe(true);
    expect(pokeAlertsInviteDue(input({ pokesEnabled: true }))).toBe(true);
  });

  it("needs a poke or challenge the player had not seen on this visit", () => {
    expect(pokeAlertsInviteDue(input({ unseenNudge: false }))).toBe(false);
  });

  it("never shows where notifications cannot work or are not this person's to decide", () => {
    expect(pokeAlertsInviteDue(input({ pushSupported: false }))).toBe(false);
    expect(pokeAlertsInviteDue(input({ signedIn: false }))).toBe(false);
    expect(pokeAlertsInviteDue(input({ impersonating: true }))).toBe(false);
  });

  it("never shows once iOS has an answer, either way", () => {
    expect(pokeAlertsInviteDue(input({ permission: "granted" }))).toBe(false);
    expect(pokeAlertsInviteDue(input({ permission: "denied" }))).toBe(false);
    expect(pokeAlertsInviteDue(input({ permission: "unsupported" }))).toBe(false);
  });

  it("respects pokes switched off", () => {
    expect(pokeAlertsInviteDue(input({ pokesEnabled: false }))).toBe(false);
  });

  it("waits for everything it reads rather than guess", () => {
    expect(pokeAlertsInviteDue(input({ permission: null }))).toBe(false);
    expect(pokeAlertsInviteDue(input({ pokesEnabled: undefined }))).toBe(false);
    expect(pokeAlertsInviteDue(input({ flags: undefined }))).toBe(false);
  });

  it("never comes back after either answer, on any device", () => {
    const dismissed = pokeAlertsInviteAnswered(undefined, "dismissed", NOW);
    const turnedOn = pokeAlertsInviteAnswered({ shown: 1 }, "turn_on", NOW);
    const later = new Date(NOW.getTime() + 90 * 86_400_000);
    expect(pokeAlertsInviteDue(input({ inviteFlag: dismissed, now: later }))).toBe(false);
    expect(pokeAlertsInviteDue(input({ inviteFlag: turnedOn, now: later }))).toBe(false);
    expect(turnedOn).toEqual({ shown: 1, choice: "turn_on", at: NOW.toISOString() });
  });

  it("retires itself when it is only ever ignored", () => {
    let flag: unknown;
    for (let visit = 0; visit < POKE_ALERTS_INVITE_MAX_VISITS; visit++) {
      expect(pokeAlertsInviteDue(input({ inviteFlag: flag }))).toBe(true);
      flag = pokeAlertsInviteSeen(flag, NOW);
    }
    expect(readPokeAlertsInviteFlag(flag)).toMatchObject({
      answered: false,
      shown: POKE_ALERTS_INVITE_MAX_VISITS,
    });
    expect(pokeAlertsInviteDue(input({ inviteFlag: flag }))).toBe(false);
  });

  it("treats a value it cannot read as answered", () => {
    expect(readPokeAlertsInviteFlag("yes").answered).toBe(true);
    expect(pokeAlertsInviteDue(input({ inviteFlag: 1 }))).toBe(false);
    expect(readPokeAlertsInviteFlag({ shown: "many" })).toEqual({
      answered: false,
      shown: 0,
      lastAt: null,
    });
  });

  it("stays answered when the card's own seen write is stored after the answer", () => {
    // The card writes "seen" when it shows and the answer on the tap; the
    // server stores them through this merge whichever arrives first.
    const seen = pokeAlertsInviteSeen(undefined, NOW);
    const answered = pokeAlertsInviteAnswered(seen, "dismissed", NOW);
    for (const stored of [
      mergePokeAlertsInviteFlag(mergePokeAlertsInviteFlag(undefined, seen), answered),
      mergePokeAlertsInviteFlag(mergePokeAlertsInviteFlag(undefined, answered), seen),
    ]) {
      expect(readPokeAlertsInviteFlag(stored)).toMatchObject({ answered: true, shown: 1 });
      expect(pokeAlertsInviteDue(input({ inviteFlag: stored }))).toBe(false);
    }
  });

  it("stays answered when a second device writes seen from flags it read earlier", () => {
    const answered = pokeAlertsInviteAnswered({ shown: 2 }, "dismissed", NOW);
    const stale = pokeAlertsInviteSeen(undefined, new Date(NOW.getTime() + 60_000));
    const stored = mergePokeAlertsInviteFlag(answered, stale);
    expect(readPokeAlertsInviteFlag(stored)).toMatchObject({ answered: true, shown: 2 });
    expect(pokeAlertsInviteDue(input({ inviteFlag: stored }))).toBe(false);
  });

  it("stays away right after another notification ask", () => {
    expect(pokeAlertsInviteDue(input({ otherAskThisSession: true }))).toBe(false);
    const answered = (msAgo: number) => ({
      choice: "not_now",
      at: new Date(NOW.getTime() - msAgo).toISOString(),
    });
    expect(pokeAlertsInviteDue(input({ playReminderFlag: answered(60_000) }))).toBe(false);
    expect(
      pokeAlertsInviteDue(input({ playReminderFlag: answered(NOTIFICATION_ASK_QUIET_MS + 1) })),
    ).toBe(true);
  });
});

describe("the flags the card decides from", () => {
  const flags = { [USER_FLAG_KEYS.pokeAlertsInvite]: { shown: 1 } };
  const read = { data: { flags }, isFetchedAfterMount: true, isFetching: false, isSuccess: true };

  it("are the ones read for this visit", () => {
    expect(flagsReadForVisit(read)).toBe(flags);
  });

  it("are unknown while only a cached copy from before the visit exists", () => {
    // What a device left open holds after another one answered.
    expect(flagsReadForVisit({ ...read, isFetchedAfterMount: false })).toBeUndefined();
    expect(flagsReadForVisit({ ...read, isFetching: true })).toBeUndefined();
    expect(
      pokeAlertsInviteDue(input({ flags: flagsReadForVisit({ ...read, isFetching: true }) })),
    ).toBe(false);
  });

  it("are unknown when the read failed or has not come back", () => {
    expect(flagsReadForVisit({ ...read, isSuccess: false })).toBeUndefined();
    expect(
      flagsReadForVisit({
        data: undefined,
        isFetchedAfterMount: false,
        isFetching: true,
        isSuccess: false,
      }),
    ).toBeUndefined();
  });
});

describe("the card's answers", () => {
  const source = readFileSync(join(__dirname, "../components/PokeAlertsInvite.tsx"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

  it("take the card away before anything is awaited", () => {
    const answer = source.slice(
      source.indexOf("const answer ="),
      source.indexOf("const onDismiss"),
    );
    expect(answer).toContain('setPhase("done")');
    expect(answer).not.toMatch(/\bawait\b/);
    // Turn on answers first; the registration it awaits comes after.
    const turnOn = source.slice(
      source.indexOf("const onTurnOn"),
      source.indexOf('if (phase !== "shown")'),
    );
    expect(turnOn.indexOf('answer("turn_on")')).toBeGreaterThan(-1);
    expect(turnOn.indexOf('answer("turn_on")')).toBeLessThan(turnOn.indexOf("await "));
  });

  it("decide from a read made for the visit, not a cached one", () => {
    expect(source).toContain("flagsReadForVisit(flagsQuery)");
    expect(source).toMatch(/staleTime: 0/);
    expect(source).not.toMatch(/flagsQuery\.data/);
  });
});

describe("a poke or challenge the player has not seen", () => {
  const item = (kind: string, at: string) => ({ kind, at }) as never;
  const opened = "2026-12-24T12:00:00.000Z";

  it("is one newer than the last time the inbox was opened", () => {
    expect(hasUnseenNudge([item("poke", "2026-12-24T13:00:00.000Z")], opened)).toBe(true);
    expect(hasUnseenNudge([item("challenge", "2026-12-24T13:00:00.000Z")], opened)).toBe(true);
    expect(hasUnseenNudge([item("poke", "2026-12-24T11:00:00.000Z")], opened)).toBe(false);
  });

  it("counts every one for an inbox never opened", () => {
    expect(hasUnseenNudge([item("challenge", "2026-12-20T11:00:00.000Z")], null)).toBe(true);
    expect(hasUnseenNudge([], null)).toBe(false);
  });

  it("is never a friend request, a link join or a team message", () => {
    const at = "2026-12-24T13:00:00.000Z";
    for (const kind of ["friend_accepted", "link_joined", "team_message"]) {
      expect(hasUnseenNudge([item(kind, at)], opened)).toBe(false);
    }
  });
});

describe("the card itself", () => {
  const read = (...path: string[]) => readFileSync(join(__dirname, ...path), "utf8");
  const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("says what you get, with one action and a way to dismiss it", () => {
    expect(POKE_ALERTS_INVITE_COPY.title).toBe("Get notified when friends poke or challenge you");
    expect(POKE_ALERTS_INVITE_COPY.action).toBe("Turn on");
    expect(POKE_ALERTS_INVITE_COPY.dismissLabel).toBe("Dismiss");
  });

  it("keeps its answer on the server and reports under its own trigger", () => {
    const src = code(read("..", "components", "PokeAlertsInvite.tsx"));
    expect(USER_FLAG_KEYS.pokeAlertsInvite).toBe("push.poke-alerts-invite");
    expect(src).toContain("USER_FLAG_KEYS.pokeAlertsInvite");
    expect(src).toContain('ensurePushRegistered(token, user.id, "inbox")');
    expect(src).not.toMatch(/localStorage|deviceCache|AsyncStorage/);
  });

  it("never opens Settings, turns on the reminder or changes a preference", () => {
    const src = code(read("..", "components", "PokeAlertsInvite.tsx"));
    expect(src).not.toMatch(/openSettings|Linking/);
    expect(src).not.toMatch(/enablePlayReminder|saveNotificationPrefs|playReminderEnabled/);
  });

  it("is not a sheet and is mounted only inside the inbox list", () => {
    const src = code(read("..", "components", "PokeAlertsInvite.tsx"));
    expect(src).not.toMatch(/\bSheet\b|\bModal\b/);
    const inbox = code(read("..", "screens", "Inbox.tsx"));
    expect(inbox).toContain("<PokeAlertsInvite unseenNudge={unseenNudge} />");
  });
});
