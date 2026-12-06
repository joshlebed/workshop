// Rules and copy for the in-app Feedback sheet (`src/feedback/`), kept out of
// the components so they are testable without a renderer. The sheet shows the
// person exactly what is sent along with their words (`feedbackContextLine`);
// if you attach something new, name it there and on the privacy page
// (`src/lib/legal.ts`).

import { ApiError } from "@workshop/api-client/apiError";
import { FEEDBACK_MAX_LENGTH } from "@workshop/shared/feedback";

/** What a screen knows about itself when it opens the sheet. */
export interface FeedbackScreenContext {
  gameId?: string;
  gameTitle?: string;
  /** The day being viewed, `YYYY-MM-DD`. */
  periodKey?: string;
}

/** The sheet's full context: the screen's own, plus the route it is on. */
export interface FeedbackContext extends FeedbackScreenContext {
  /** Route template, e.g. `/games/[id]`; `/` is the Games home. */
  screen: string;
}

export const FEEDBACK_SENT_MESSAGE = "Sent. Thanks, a human reads every one.";
export const FEEDBACK_PLACEHOLDER = "An idea, a bug, anything.";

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

function platformLabel(os: string): string {
  if (os === "ios") return "iOS";
  if (os === "android") return "Android";
  return "Web";
}

/**
 * The one line under the text box naming everything sent with the feedback
 * besides the account: where the person was, the app version, the platform.
 */
export function feedbackContextLine(input: {
  context: FeedbackContext;
  version: string | null;
  os: string;
}): string {
  const { context } = input;
  const label = feedbackScreenLabel(context.screen, context.gameTitle);
  const where = label && context.periodKey ? `${label}, ${context.periodKey}` : label;
  const parts = [where, input.version ? `v${input.version}` : null, platformLabel(input.os)];
  return `Sent with it: ${parts.filter((part) => part !== null).join(" · ")}`;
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
    if (error.status === 429) return "That's today's limit for feedback. Try again tomorrow.";
    if (error.status === 400) return "That couldn't be sent. Shorten it and try again.";
  }
  return "Couldn't send. Check your connection and try again.";
}
