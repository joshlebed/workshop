import type { MyFeedbackThread, PlayerMessage } from "@workshop/shared/feedback";
import { describe, expect, it } from "vitest";
import {
  canSendReply,
  feedbackRowAction,
  feedbackThreadHref,
  orderThreads,
  teamWroteLast,
  threadTitle,
  youFeedbackSummary,
} from "./threads";

const message = (fromAdmin: boolean, body = "hi"): PlayerMessage => ({
  id: `${fromAdmin}-${body}`,
  fromAdmin,
  body,
  createdAt: "2026-12-10T10:00:00.000Z",
});

function thread(id: string, messages: PlayerMessage[] = []): MyFeedbackThread {
  return {
    id,
    feedback:
      id === "direct"
        ? null
        : { id, body: "the board is slow", createdAt: "2026-12-09T10:00:00.000Z", images: [] },
    messages,
    canReply: messages.some((m) => m.fromAdmin),
    updatedAt: "2026-12-10T10:00:00.000Z",
  };
}

describe("feedback threads", () => {
  it("links to one thread or the whole page", () => {
    expect(feedbackThreadHref("direct")).toBe("/feedback?thread=direct");
    expect(feedbackThreadHref()).toBe("/feedback");
  });

  it("puts the asked-for thread first and keeps the rest in order", () => {
    const threads = [thread("a"), thread("b"), thread("direct")];
    expect(orderThreads(threads, "direct").map((t) => t.id)).toEqual(["direct", "a", "b"]);
    expect(orderThreads(threads, "missing").map((t) => t.id)).toEqual(["a", "b", "direct"]);
    expect(orderThreads(threads, null).map((t) => t.id)).toEqual(["a", "b", "direct"]);
  });

  it("knows who wrote last", () => {
    expect(teamWroteLast(thread("a"))).toBe(false);
    expect(teamWroteLast(thread("a", [message(true)]))).toBe(true);
    expect(teamWroteLast(thread("a", [message(true), message(false)]))).toBe(false);
  });

  it("words the headings and the You page row", () => {
    expect(threadTitle(thread("direct"))).toBe("Messages from HighScore");
    expect(threadTitle(thread("a"))).toBe("Your feedback");
    expect(youFeedbackSummary([thread("a")])).toBe("1 sent");
    expect(youFeedbackSummary([thread("a"), thread("b", [message(true)])])).toBe(
      "2 sent · HighScore replied",
    );
    expect(youFeedbackSummary([thread("direct", [message(true)])])).toBe("HighScore replied");
    expect(youFeedbackSummary([thread("direct", [message(true), message(false)])])).toBe(
      "Messages from HighScore",
    );
  });

  it("sends 1 to 2,000 characters", () => {
    expect(canSendReply("   ")).toBe(false);
    expect(canSendReply(" ok ")).toBe(true);
    expect(canSendReply("x".repeat(2001))).toBe(false);
  });
});

describe("You → Help → Feedback", () => {
  it("opens the sheet with no threads, the page otherwise or while loading", () => {
    expect(feedbackRowAction([])).toBe("compose");
    expect(feedbackRowAction([thread("a")])).toBe("page");
    expect(feedbackRowAction([thread("direct", [message(true)])])).toBe("page");
    expect(feedbackRowAction(undefined)).toBe("page");
  });
});
