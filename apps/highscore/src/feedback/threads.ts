// Pure rules for the player's threads with the team (`/feedback`, the You
// page's Feedback group, team rows in the inbox). The server decides what is in
// a thread and who may answer (`canReply`); this only orders and words it.

import type { MyFeedbackThread } from "@workshop/shared/feedback";
import { DIRECT_THREAD_ID, PLAYER_MESSAGE_MAX_LENGTH } from "@workshop/shared/feedback";
import type { Href } from "expo-router";

/** The feedback page, opened at one thread (inbox rows, pushes). */
export function feedbackThreadHref(threadId?: string): Href {
  return (threadId ? `/feedback?thread=${encodeURIComponent(threadId)}` : "/feedback") as Href;
}

/** The thread a tap asked for first, then the rest as the server ordered them. */
export function orderThreads(
  threads: readonly MyFeedbackThread[],
  focusId: string | null | undefined,
): MyFeedbackThread[] {
  const focused = focusId ? threads.find((t) => t.id === focusId) : undefined;
  return focused ? [focused, ...threads.filter((t) => t !== focused)] : [...threads];
}

/** The team wrote last: the player has something to read. */
export function teamWroteLast(thread: MyFeedbackThread): boolean {
  return thread.messages.at(-1)?.fromAdmin === true;
}

/** The thread's heading. */
export function threadTitle(thread: MyFeedbackThread): string {
  return thread.id === DIRECT_THREAD_ID ? "Messages from HighScore" : "Your feedback";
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
