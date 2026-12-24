// Rules and copy for the in-app Feedback sheet (`src/feedback/`), kept out of
// the components so they are testable without a renderer. Keep the copy short:
// a label, not a sentence. The sheet does not list what is sent with the text
// (the screen, the game and day, the app version, build and platform); the privacy
// page (`src/lib/legal.ts`) does, so a new attached field goes there. Images
// are picked by `feedbackImagePicker` (a platform pair) and uploaded one by
// one before the message that names them.

import { ApiError, apiErrorCode } from "@workshop/api-client/apiError";
import {
  FEEDBACK_BUILD_ERROR_CODES,
  FEEDBACK_MAX_LENGTH,
  type FeedbackBuildRequest,
} from "@workshop/shared/feedback";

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
      return "Profile";
    case "/admin":
      return "Admin dashboard";
    default:
      return null;
  }
}

/** Wait for all images so a send never silently drops a pending upload. */
export function canSendFeedback(
  draft: string,
  pending: boolean,
  uploading = false,
  imageCount = 0,
): boolean {
  return !pending && !uploading && (draft.trim().length > 0 || imageCount > 0);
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

// Only the operator's input can replace this instruction. The server loads
// the reports separately and fences them as untrusted data.
export function feedbackBuildRequest(feedbackIds: string[], comment: string): FeedbackBuildRequest {
  return {
    feedbackIds,
    intent: "fix",
    comment:
      comment.trim() ||
      "Investigate the reported issue. If a fix is warranted, implement it, verify it, and open a PR. Otherwise, explain your findings. Do not merge until the operator explicitly approves it in this task after the PR opens.",
  };
}

/** Reuse an idempotency key for an unchanged send. */
export function buildRequestKey(feedbackIds: readonly string[], comment: string): string {
  return JSON.stringify([feedbackIds, comment.trim()]);
}

/**
 * What a failed "send to build" means for the next tap.
 * `uncertain`: Niteshift may have started a task (or the send is still out), so
 * Send stays locked until someone checks niteshift.dev. `retryable`: Niteshift
 * provably started nothing; the same send may go again. `stale`: the server no
 * longer matches this send to its key. Discard that key. `other`: anything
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
