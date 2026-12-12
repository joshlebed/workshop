// Rules and copy for the in-app Feedback sheet (`src/feedback/`), kept out of
// the components so they are testable without a renderer. Keep the copy short:
// a label, not a sentence. The sheet does not list what is sent with the text
// (the screen, the game and day, the app version and platform); the privacy
// page (`src/lib/legal.ts`) does, so a new attached field goes there. Images
// are picked by `feedbackImagePicker` (a platform pair) and uploaded one by
// one before the message that names them.

import { ApiError, apiErrorCode } from "@workshop/api-client/apiError";
import { FEEDBACK_BUILD_ERROR_CODES, FEEDBACK_MAX_LENGTH } from "@workshop/shared/feedback";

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
    case "/admin":
      return "Admin dashboard";
    default:
      return null;
  }
}

/**
 * Send is open exactly when there is text to send and nothing in flight: no
 * send, and no image still uploading (it would be left off the message).
 */
export function canSendFeedback(draft: string, pending: boolean, uploading = false): boolean {
  return !pending && !uploading && draft.trim().length > 0;
}

export const FEEDBACK_IMAGE_TOO_LARGE_MESSAGE = "Image too large (max 3 MB)";

/** What to tell the person when an image could not be added. */
export function feedbackImageErrorMessage(error: unknown): string {
  const code = apiErrorCode(error);
  if (code === "IMAGE_TOO_LARGE") return FEEDBACK_IMAGE_TOO_LARGE_MESSAGE;
  if (code === "IMAGE_INVALID") return "Use a PNG or JPEG";
  if (error instanceof ApiError && error.status === 429) return "Image limit reached for today";
  return "Couldn't add image";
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

/**
 * What a failed "send to build" means for the next tap.
 * `uncertain`: Niteshift may have started a task (or the send is still out), so
 * Send stays locked until someone checks niteshift.dev. `retryable`: Niteshift
 * provably started nothing; the same send may go again. `stale`: the server no
 * longer matches this send to its preview; preview again. `other`: anything
 * else (validation, not set up, offline before the request left).
 */
export type BuildSendFailure = "uncertain" | "retryable" | "stale" | "other";

export function buildSendFailure(error: unknown): BuildSendFailure {
  switch (apiErrorCode(error)) {
    case FEEDBACK_BUILD_ERROR_CODES.outcomeUnknown:
    case FEEDBACK_BUILD_ERROR_CODES.unresolved:
    case FEEDBACK_BUILD_ERROR_CODES.inProgress:
      return "uncertain";
    case FEEDBACK_BUILD_ERROR_CODES.notAccepted:
      return "retryable";
    case FEEDBACK_BUILD_ERROR_CODES.keyMismatch:
      return "stale";
    default:
      // No answer at all (a dropped connection), or a 5xx with no code (the
      // gateway gave up on the server): it may have sent, so not a failure.
      if (!(error instanceof ApiError)) return "uncertain";
      return error.status >= 500 ? "uncertain" : "other";
  }
}
