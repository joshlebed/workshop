// Rules and copy for the in-app Feedback sheet (`src/feedback/`), kept out of
// the components so they are testable without a renderer. Keep the copy short:
// a label, not a sentence. The sheet does not list what is sent with the text
// (the screen, the game and day, the app version and platform); the privacy
// page (`src/lib/legal.ts`) does, so a new attached field goes there.

import { ApiError } from "@workshop/api-client/apiError";
import { FEEDBACK_MAX_LENGTH } from "@workshop/shared/feedback";

/** What a screen knows about itself when it opens the sheet. */
export interface FeedbackScreenContext {
  gameId?: string;
  /** The day being viewed, `YYYY-MM-DD`. */
  periodKey?: string;
}

/** The sheet's full context: the screen's own, plus the route it is on. */
export interface FeedbackContext extends FeedbackScreenContext {
  /** Route template, e.g. `/games/[id]`; `/` is the Games home. */
  screen: string;
}

export const FEEDBACK_SENT_MESSAGE = "Feedback sent";
export const FEEDBACK_PLACEHOLDER = "Your bug report or feature idea";

/** Show the character count once the text is this close to the limit. */
const COUNTER_FROM = FEEDBACK_MAX_LENGTH - 200;

/**
 * expo-router segments to the stored route template. Group segments such as
 * `(tabs)` are layout only, so the Games home is `/`.
 */
export function feedbackScreen(segments: readonly string[]): string {
  return `/${segments.filter((s) => !(s.startsWith("(") && s.endsWith(")"))).join("/")}`;
}

/** A plain name for the screen, or null when the route has none worth showing. */
export function feedbackScreenLabel(screen: string, gameTitle?: string): string | null {
  switch (screen) {
    case "/":
      return "Games home";
    case "/games/[id]":
      return gameTitle ? `${gameTitle} board` : "Game board";
    case "/friends":
      return "Friends";
    case "/friends/[userId]":
      return "Friend profile";
    case "/profile":
      return "You page";
    default:
      return null;
  }
}

/** Send is open exactly when there is something to send and nothing in flight. */
export function canSendFeedback(draft: string, pending: boolean): boolean {
  return !pending && draft.trim().length > 0;
}

/** "1,950 / 2,000" near the limit, otherwise null. */
export function feedbackCounter(draft: string): string | null {
  if (draft.length < COUNTER_FROM) return null;
  return `${draft.length.toLocaleString("en-US")} / ${FEEDBACK_MAX_LENGTH.toLocaleString("en-US")}`;
}

/** What to tell the person when a send fails. Their text is never cleared. */
export function feedbackSendErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return "Daily limit reached. Try again tomorrow.";
    if (error.status === 400) return "Couldn't send. Try shortening it.";
  }
  return "Couldn't send. Check your connection.";
}

/**
 * Identifies one "send to build" request: the selected rows, in order, and the
 * instruction. The admin card unlocks Send only while the preview on screen
 * was made from the same key.
 */
export function buildRequestKey(feedbackIds: readonly string[], comment: string): string {
  return JSON.stringify([feedbackIds, comment.trim()]);
}
