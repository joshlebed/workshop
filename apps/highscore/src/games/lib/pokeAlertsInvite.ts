// Rules for the inbox's "turn on notifications" card
// (`components/PokeAlertsInvite.tsx`; apps/highscore/CLAUDE.md → "Pokes and
// challenges"). Sending a poke or a challenge never needs the sender's
// notifications, so this card is the one place HighScore suggests them for
// pokes: a single quiet line above the inbox, at the moment its benefit is on
// screen (a poke or challenge the player has only just found out about).
//
// It must never nag. It shows only when all of these hold:
//   - a signed-in account on its own device (never while impersonating);
//   - a build that can receive pushes (never web or an old binary);
//   - iOS has never been asked. Someone who answered the system dialog,
//     either way, has decided; the Notifications screen is their way back;
//   - "Pokes and challenges" is not switched off for the account;
//   - the card has not been answered (Turn on or the X) on any device, and
//     has been seen on fewer than `POKE_ALERTS_INVITE_MAX_VISITS` visits, so
//     ignoring it retires it too. The card reads the flag for each visit
//     (`flagsReadForVisit`), never from a cache another device has outdated;
//   - this visit found a poke or challenge the player had not seen yet;
//   - no other notification ask was just shown (`lib/notificationAsks.ts`).
//
// The answer lives in `user_flags` (`USER_FLAG_KEYS.pokeAlertsInvite`), never
// on the device, so a reinstall or a second device does not ask again.

import type { InboxItem } from "@workshop/shared/games";
import { pokeAlertsInviteProgress } from "@workshop/shared/userFlags";
import { flagTime, withinAskQuietWindow } from "../../lib/notificationAsks";
import type { PushPermissionStatus } from "../../lib/pushNotifications";

/** Inbox visits the card may be seen on before it stops showing by itself. */
export const POKE_ALERTS_INVITE_MAX_VISITS = 3;

/** The card's words, in one place for the screen, the tests and the PR. */
export const POKE_ALERTS_INVITE_COPY = {
  title: "Get notified when friends poke or challenge you",
  action: "Turn on",
  dismissLabel: "Dismiss",
  /** Toast once iOS allowed notifications and this device is registered. */
  turnedOn: "Notifications on",
  /**
   * Toast when this device could not register (no network, or iOS allowed
   * notifications and gave no token). The next launch registers an allowed
   * device by itself.
   */
  failed: "Couldn't turn on notifications",
} as const;

export type PokeAlertsInviteChoice = "turn_on" | "dismissed";

/** What the `user_flags` value says, read leniently (another client may have written it). */
export interface PokeAlertsInviteState {
  /** Turn on or the X was tapped, on any device. */
  answered: boolean;
  /** Visits the card was seen on. */
  shown: number;
  /** The last time it was seen or answered, epoch ms. */
  lastAt: number | null;
}

/**
 * Answered and seen come from the reader the server stores by
 * (`@workshop/shared/userFlags`): a "seen" write never replaces an answer
 * there and the count never drops, whatever order the writes arrive in.
 */
export function readPokeAlertsInviteFlag(value: unknown): PokeAlertsInviteState {
  return { ...pokeAlertsInviteProgress(value), lastAt: flagTime(value, ["at", "lastShownAt"]) };
}

/**
 * The account's flags once they have been read for this inbox visit, and
 * undefined (not known yet, so no card) until then: while that read is out,
 * when it failed, and when all there is was cached before the visit. A second
 * device can hold flags from before the answer for as long as it stays open.
 */
export function flagsReadForVisit(query: {
  data: { flags: Record<string, unknown> } | undefined;
  isFetchedAfterMount: boolean;
  isFetching: boolean;
  isSuccess: boolean;
}): Record<string, unknown> | undefined {
  if (!query.isFetchedAfterMount || query.isFetching || !query.isSuccess) return undefined;
  return query.data?.flags;
}

/** The flag after the card was seen on one more visit. */
export function pokeAlertsInviteSeen(value: unknown, now: Date): Record<string, unknown> {
  const state = readPokeAlertsInviteFlag(value);
  return { shown: state.shown + 1, lastShownAt: now.toISOString() };
}

/** The flag after an answer; the seen count is kept for the record. */
export function pokeAlertsInviteAnswered(
  value: unknown,
  choice: PokeAlertsInviteChoice,
  now: Date,
): Record<string, unknown> {
  const state = readPokeAlertsInviteFlag(value);
  return { shown: state.shown, choice, at: now.toISOString() };
}

/**
 * Whether this visit found a poke or challenge the player had not seen:
 * newer than the last time they opened the inbox (all of them when they never
 * have). Read it from the response made for this visit, before the screen
 * marks the inbox opened.
 */
export function hasUnseenNudge(
  items: readonly Pick<InboxItem, "kind" | "at">[],
  openedAt: string | null,
): boolean {
  return items.some(
    (item) =>
      (item.kind === "poke" || item.kind === "challenge") &&
      (openedAt === null || item.at > openedAt),
  );
}

export interface PokeAlertsInviteInput {
  signedIn: boolean;
  impersonating: boolean;
  pushSupported: boolean;
  /** The OS permission; null while it is being read. */
  permission: PushPermissionStatus | null;
  /** `NotificationPrefs.pokesEnabled`; undefined while the prefs load. */
  pokesEnabled: boolean | null | undefined;
  /** The account's `user_flags`; undefined while they load. */
  flags: Record<string, unknown> | undefined;
  /** `flags[USER_FLAG_KEYS.pokeAlertsInvite]`. */
  inviteFlag: unknown;
  /** `flags[USER_FLAG_KEYS.playReminderPrompted]`: the other ask's answer. */
  playReminderFlag: unknown;
  /** `hasUnseenNudge` for this visit. */
  unseenNudge: boolean;
  /** Another notification ask was already on screen in this app session. */
  otherAskThisSession: boolean;
  now: Date;
}

/** Whether the card may be put on screen for this visit. Anything unknown means no. */
export function pokeAlertsInviteDue(input: PokeAlertsInviteInput): boolean {
  if (!input.signedIn || input.impersonating || !input.pushSupported) return false;
  if (input.permission !== "undetermined") return false;
  // Undefined = still loading; null / true = the default, on.
  if (input.pokesEnabled === undefined || input.pokesEnabled === false) return false;
  if (input.flags === undefined) return false;
  if (!input.unseenNudge || input.otherAskThisSession) return false;
  const state = readPokeAlertsInviteFlag(input.inviteFlag);
  if (state.answered || state.shown >= POKE_ALERTS_INVITE_MAX_VISITS) return false;
  // The daily-reminder sheet was answered moments ago: not two asks in a row.
  if (withinAskQuietWindow(flagTime(input.playReminderFlag, ["at"]), input.now.getTime()))
    return false;
  return true;
}
