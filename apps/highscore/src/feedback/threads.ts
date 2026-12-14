// Pure rules for the player's threads with the team (`/feedback`, the You
// page's Feedback group, team rows in the inbox). The server decides what is in
// a thread and who may answer (`canReply`); this only orders and words it.

import { ApiError } from "@workshop/api-client/apiError";
import { TEAM_DISPLAY_NAME } from "@workshop/shared/constants";
import type { MyFeedbackThread } from "@workshop/shared/feedback";
import { IMAGE_ONLY_PREVIEW, PLAYER_MESSAGE_MAX_LENGTH } from "@workshop/shared/feedback";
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

/**
 * Who on the team wrote a message, as the player reads it: "Josh (HighScore
 * dev)" when the server named the admin, else the team ("HighScore"), which is
 * also what an older server's messages show.
 */
export function teamAuthorName(adminName: unknown): string {
  const name = typeof adminName === "string" ? adminName.trim() : "";
  return name ? `${name} (${TEAM_DISPLAY_NAME} dev)` : TEAM_DISPLAY_NAME;
}

/** One stable subject even as the most recent reply changes. */
export function threadPreview(thread: MyFeedbackThread) {
  const last = thread.messages.at(-1);
  const fromTeam = last?.fromAdmin === true;
  return {
    subject: thread.feedback
      ? thread.feedback.body.replace(/\s+/g, " ") || IMAGE_ONLY_PREVIEW
      : "Messages from HighScore",
    author: last ? (fromTeam ? teamAuthorName(last.adminName) : "You") : "Sent",
    fromTeam,
    reply: last ? last.body.replace(/\s+/g, " ") || IMAGE_ONLY_PREVIEW : undefined,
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

/** Count completed uploads only. */
export function canSendReply(text: string, imageCount = 0): boolean {
  const trimmed = text.trim();
  return (trimmed.length > 0 || imageCount > 0) && trimmed.length <= PLAYER_MESSAGE_MAX_LENGTH;
}

/** Keep actionable server responses, including moderation and impersonation errors. */
export function replyErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return "Couldn’t send. Check your connection and try again.";
  if (error.status === 429) return "Daily reply limit reached. Try again tomorrow.";
  if (error.status >= 500) return "Couldn’t send your reply. Try again later.";
  return error.message;
}
