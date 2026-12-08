// Rules for the pokes v2 launch prompt (docs/highscore-pokes-v2.md, "Push"):
// the one-time sheet on the Games home that says what is new and asks for
// push. Kept out of the component so it is testable without a renderer (same
// shape as shareOnboarding.ts). The component is
// `src/components/PokesLaunchPrompt.tsx`.
//
// Once per account: any value on the `push.pokes-launch-prompt` flag ends it.

import { USER_FLAG_KEYS } from "@workshop/shared/constants";
import type { PushPermissionStatus } from "./pushNotifications";

/** An account younger than this is not shown the prompt (it is asked at its first poke or score). */
export const LAUNCH_PROMPT_MIN_ACCOUNT_AGE_MS = 24 * 60 * 60 * 1000;

export type LaunchPromptChoice = "turn_on" | "not_now" | "seen" | "skipped";

export interface LaunchPromptFlagValue {
  choice: LaunchPromptChoice;
  at: string;
}

export function launchPromptFlagValue(
  choice: LaunchPromptChoice,
  now: Date,
): LaunchPromptFlagValue {
  return { choice, at: now.toISOString() };
}

export interface LaunchPromptInput {
  /** `usePokesV2()`. */
  pokesV2: boolean;
  /** `Platform.OS`. The prompt is iOS only. */
  os: string;
  /** `isPushSupported()`: this binary has the notifications module. */
  pushSupported: boolean;
  /** An admin is viewing someone else's account. */
  impersonating: boolean;
  /** `GET /v1/users/me/flags`; `undefined` until it resolves. */
  flags: Record<string, unknown> | undefined;
  /** `user.createdAt`. */
  accountCreatedAt: string | null | undefined;
  now: Date;
  /**
   * A score was posted earlier in this app session. Its own push ask (the
   * daily-reminder pre-prompt) may be on screen or just answered, so the
   * launch prompt waits for a later launch.
   */
  scorePostedThisSession: boolean;
}

/**
 * - `none`: never for this viewer now (not v2, not iOS, no push, impersonating,
 *   already dealt with, or a score was posted this session).
 * - `wait`: the flags are still loading. Show nothing.
 * - `skip`: the account is under a day old. Write `skipped` and never show it.
 * - `show`: open the sheet (the variant depends on the OS permission).
 */
export type LaunchPromptPlan = "none" | "wait" | "skip" | "show";

export function planLaunchPrompt(input: LaunchPromptInput): LaunchPromptPlan {
  if (!input.pokesV2 || input.os !== "ios" || !input.pushSupported || input.impersonating) {
    return "none";
  }
  if (input.flags === undefined) return "wait";
  if (input.flags[USER_FLAG_KEYS.pokesLaunchPrompt] !== undefined) return "none";
  const created = input.accountCreatedAt ? Date.parse(input.accountCreatedAt) : Number.NaN;
  if (
    !Number.isFinite(created) ||
    input.now.getTime() - created < LAUNCH_PROMPT_MIN_ACCOUNT_AGE_MS
  ) {
    return "skip";
  }
  if (input.scorePostedThisSession) return "none";
  return "show";
}

/**
 * - `ask`: iOS has never asked. Turn on opens the iOS dialog.
 * - `settings`: iOS says denied. The button opens the app's Settings page.
 * - `note`: push is already on. What's new, no ask.
 * Null: push turned out to be unavailable; show nothing.
 */
export type LaunchPromptVariant = "ask" | "settings" | "note";

export function launchPromptVariant(permission: PushPermissionStatus): LaunchPromptVariant | null {
  switch (permission) {
    case "undetermined":
      return "ask";
    case "denied":
      return "settings";
    case "granted":
      return "note";
    default:
      return null;
  }
}

/** What a close of each variant writes when the player gave no other answer. */
export function dismissChoice(variant: LaunchPromptVariant): LaunchPromptChoice {
  return variant === "note" ? "seen" : "not_now";
}

/**
 * Whether the home focus may start the prompt now: focused, signed in, and
 * not already started for this account. Keyed by account because the home
 * stays mounted across a sign-out and a sign-in to another account in the
 * same session; a plain "started" flag kept the new account from ever being
 * asked until the next launch.
 */
export function launchPromptMayStart(input: {
  focused: boolean;
  /** The account the prompt was last started for; null when not started. */
  startedFor: string | null;
  userId: string | null;
}): boolean {
  if (!input.focused || !input.userId) return false;
  return input.startedFor !== input.userId;
}
