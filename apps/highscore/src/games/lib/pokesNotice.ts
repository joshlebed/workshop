// When the Games home tells a player that pokes and challenges no longer need
// notifications (Dec 2026), and how closing it sticks. Pure, so the rules are
// testable; `hooks/usePokesNotice.ts` supplies the device and server reads and
// `components/PokesNotice.tsx` only draws it.
//
// Two answers must agree before it shows. The server says the account is in
// the audience (on HighScore for iOS before the change, no push device, not
// dismissed: `apps/backend/src/lib/pokesNotice.ts`), and this device says its
// notifications are off. Anything not known yet, unsupported or failed hides
// it: a notice that is wrong for the player is worse than one that is missing.
// It never asks for the permission and has no action but its close button.
//
// Temporary: remove with the server rule once the audience has seen it
// (owner: operator).

import type { PushPermissionStatus } from "../../lib/pushNotifications";

export const POKES_NOTICE_COPY = {
  body: "You can now send pokes and challenges without turning on notifications.",
  dismissLabel: "Dismiss",
} as const;

/** Device-cache key for a dismissal made on this device (one account's). */
export const POKES_NOTICE_DISMISSED_KEY = "pokes-notice.dismissed";

export const pokesNoticeQueryKey = (userId: string | null) =>
  ["me", "pokes-notice", userId] as const;

/** `pending`: not decided yet, so the home's other announcements wait too. */
export type PokesNoticeState = "pending" | "show" | "hidden";

/** What the server said for this account, if it has been asked. */
export type PokesNoticeAnswer =
  { status: "pending" } | { status: "error" } | { status: "success"; show: boolean };

export interface PokesNoticeInput {
  /** A build with push: never the website (`isPushSupported`). */
  supported: boolean;
  signedIn: boolean;
  impersonating: boolean;
  /** Closed on this device for this account, stored on the server or not yet. */
  dismissedHere: boolean;
  /** This device's read-only permission check; null until it has answered. */
  permission: PushPermissionStatus | null;
  answer: PokesNoticeAnswer;
}

type Device = Omit<PokesNoticeInput, "permission" | "answer">;

/** Whether this device may look any further (read the permission at all). */
export function pokesNoticeCandidate(input: Device): boolean {
  return input.supported && input.signedIn && !input.impersonating && !input.dismissedHere;
}

/** Notifications are off on this device: iOS was never asked, or said no. */
function pokesNoticePermissionOff(permission: PushPermissionStatus | null): boolean {
  return permission === "denied" || permission === "undetermined";
}

/** Only a device with notifications off asks the server about the account. */
export function pokesNoticeAsksServer(input: Omit<PokesNoticeInput, "answer">): boolean {
  return pokesNoticeCandidate(input) && pokesNoticePermissionOff(input.permission);
}

export function pokesNoticeState(input: PokesNoticeInput): PokesNoticeState {
  if (!pokesNoticeCandidate(input)) return "hidden";
  if (input.permission === null) return "pending";
  if (!pokesNoticePermissionOff(input.permission)) return "hidden";
  if (input.answer.status === "pending") return "pending";
  return input.answer.status === "success" && input.answer.show ? "show" : "hidden";
}

/**
 * Whether the home's other announcements (the update banner, the share-sheet
 * card) stay back. They wait while the notice is undecided or up, so the top
 * never stacks or swaps, and for the rest of a session in which it was closed:
 * their own close buttons sit where its was, so one arriving under a second
 * tap would be dismissed by accident. They return the next time the app opens.
 */
export function pokesNoticeHoldsOthers(
  state: PokesNoticeState,
  closedThisSession: boolean,
): boolean {
  return state !== "hidden" || closedThisSession;
}

/** The response is trusted only when it literally says `show: true`. */
export function pokesNoticeShown(response: unknown): boolean {
  return (
    typeof response === "object" &&
    response !== null &&
    (response as { show?: unknown }).show === true
  );
}

/** What the dismissal stores in `user_flags`; any stored value means dismissed. */
export function pokesNoticeDismissedValue(now: Date): { dismissedAt: string } {
  return { dismissedAt: now.toISOString() };
}

// A dismissal is written to this device first, so the notice is gone on the
// tap and stays gone through a reload, a relaunch or no connection; the
// account-wide flag follows, and is sent again until the server has it.

export interface PokesNoticeDismissal {
  userId: string;
  dismissedAt: string;
  /** The server has the flag; nothing left to send. */
  stored: boolean;
}

export function serializePokesNoticeDismissal(dismissal: PokesNoticeDismissal): string {
  return JSON.stringify(dismissal);
}

/** This device's dismissal for `userId`, or null (none, another account's, unreadable). */
export function readPokesNoticeDismissal(
  raw: string | null,
  userId: string | null,
): PokesNoticeDismissal | null {
  if (!raw || !userId) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.userId !== userId || typeof record.dismissedAt !== "string") return null;
  return { userId, dismissedAt: record.dismissedAt, stored: record.stored === true };
}
