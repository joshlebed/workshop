// Pure rules for the player's threads with the team (`/feedback`, the You
// page's Feedback group, team rows in the inbox). The server decides what is in
// a thread and who may answer (`canReply`); this only orders and words it.

import { ApiError } from "@workshop/api-client/apiError";
import type { MyFeedbackThread } from "@workshop/shared/feedback";
import { PLAYER_MESSAGE_MAX_LENGTH } from "@workshop/shared/feedback";
import type { Href } from "expo-router";

/** The feedback page, opened at one thread (inbox rows, pushes). */
export function feedbackThreadHref(threadId?: string): Href {
  return (threadId ? `/feedback?thread=${encodeURIComponent(threadId)}` : "/feedback") as Href;
}

/** Match the server's newest-activity-first list immediately after sending. */
export function withReply(
  threads: readonly MyFeedbackThread[],
  saved: MyFeedbackThread,
): MyFeedbackThread[] {
  return [saved, ...threads.filter((t) => t.id !== saved.id)];
}

/** One stable subject even as the most recent reply changes. */
export function threadPreview(thread: MyFeedbackThread) {
  const last = thread.messages.at(-1);
  return {
    subject: thread.feedback?.body.replace(/\s+/g, " ") ?? "Messages from HighScore",
    author: last ? (last.fromAdmin ? "HighScore" : "You") : "Sent",
    reply: last?.body.replace(/\s+/g, " "),
  };
}

/** The team wrote last: the player has something to read. */
export function teamWroteLast(thread: MyFeedbackThread): boolean {
  return thread.messages.at(-1)?.fromAdmin === true;
}

/** The You page row's second line: how much was sent, and whether the team answered last. */
export function youFeedbackSummary(threads: readonly MyFeedbackThread[]): string {
  const sent = threads.filter((t) => t.feedback !== null).length;
  const parts: string[] = [];
  if (sent > 0) parts.push(sent === 1 ? "1 sent" : `${sent} sent`);
  if (threads.some(teamWroteLast)) parts.push("HighScore replied");
  return parts.join(" · ") || "Messages from HighScore";
}

/**
 * What You → Help → Feedback does: open the sheet when the player has no
 * thread at all, else the feedback page. Before the list has loaded (or when
 * it failed) it opens the page, which shows both and has its own send button.
 */
export function feedbackRowAction(
  threads: readonly MyFeedbackThread[] | undefined,
): "compose" | "page" {
  return threads !== undefined && threads.length === 0 ? "compose" : "page";
}

/** Send is on for 1 to `PLAYER_MESSAGE_MAX_LENGTH` characters after trimming. */
export function canSendReply(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= PLAYER_MESSAGE_MAX_LENGTH;
}

/** Keep actionable server responses, including moderation and impersonation errors. */
export function replyErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return "Couldn’t send. Check your connection and try again.";
  if (error.status === 429) return "Daily reply limit reached. Try again tomorrow.";
  if (error.status >= 500) return "Couldn’t send your reply. Try again later.";
  return error.message;
}
