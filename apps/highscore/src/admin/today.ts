// What the dashboard's home says is waiting for the operator. Two things can
// wait: open feedback where the player wrote last, and server errors in the last day.
// Pure, so the wording and the "nothing waiting" rule are tested.

import type { AdminSection } from "./sections";

export interface AttentionItem {
  key: "feedback" | "errors";
  count: number;
  /** The sentence after the count: "threads with the player last". */
  text: string;
  /** Where a tap goes. */
  section: AdminSection;
  /** Errors are a problem; feedback is only something to look at. */
  tone: "spotlight" | "danger";
}

/** Null counts are "not known yet" and add nothing. */
export function attentionItems(input: {
  newFeedback: number | null;
  serverErrors: number | null;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (input.serverErrors !== null && input.serverErrors > 0) {
    items.push({
      key: "errors",
      count: input.serverErrors,
      text:
        input.serverErrors === 1
          ? "server error in the last 24 hours"
          : "server errors in the last 24 hours",
      section: "health",
      tone: "danger",
    });
  }
  if (input.newFeedback !== null && input.newFeedback > 0) {
    items.push({
      key: "feedback",
      count: input.newFeedback,
      text:
        input.newFeedback === 1 ? "thread with the player last" : "threads with the player last",
      section: "feedback",
      tone: "spotlight",
    });
  }
  return items;
}
