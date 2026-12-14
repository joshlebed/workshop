import { ApiError } from "@workshop/api-client/apiError";
import type { MyFeedbackThread, PlayerMessage } from "@workshop/shared/feedback";
import { describe, expect, it } from "vitest";
import {
  canSendReply,
  feedbackRowAction,
  feedbackThreadHref,
  replyErrorMessage,
  teamAuthorName,
  teamWroteLast,
  threadPreview,
  withReply,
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
    canReply: id !== "direct" || messages.some((m) => m.fromAdmin),
    updatedAt: "2026-12-10T10:00:00.000Z",
  };
}

describe("feedback threads", () => {
  it("links to one thread or the whole page", () => {
    expect(feedbackThreadHref("direct")).toBe("/feedback?thread=direct");
    expect(feedbackThreadHref()).toBe("/feedback");
  });

  it("moves a sent reply to the top without keeping the stale thread", () => {
    const saved = thread("b", [message(true), message(false)]);
    expect(withReply([thread("a"), thread("b"), thread("direct")], saved)).toEqual([
      saved,
      thread("a"),
      thread("direct"),
    ]);
  });

  it("labels an image-only report and reply in the list", () => {
    const t = thread("a", [{ ...message(true, ""), images: ["example.jpg"] }]);
    if (t.feedback) t.feedback.body = "";
    expect(threadPreview(t)).toMatchObject({ subject: "Image attached", reply: "Image attached" });
  });

  it("keeps the original subject and previews only the last reply", () => {
    expect(threadPreview(thread("a"))).toEqual({
      subject: "the board is slow",
      author: "Sent",
      fromTeam: false,
      reply: undefined,
    });
    expect(threadPreview(thread("a", [message(true), message(false, "works\nnow")]))).toEqual({
      subject: "the board is slow",
      author: "You",
      fromTeam: false,
      reply: "works now",
    });
    expect(threadPreview(thread("direct", [message(true)]))).toEqual({
      subject: "Messages from HighScore",
      author: "HighScore",
      fromTeam: true,
      reply: "hi",
    });
    expect(threadPreview(thread("direct", [{ ...message(true), adminName: "Josh" }])).author).toBe(
      "Josh (HighScore dev)",
    );
  });

  it("names the admin who wrote, else the team", () => {
    expect(teamAuthorName("Josh")).toBe("Josh (HighScore dev)");
    expect(teamAuthorName(" Josh ")).toBe("Josh (HighScore dev)");
    expect(teamAuthorName(null)).toBe("HighScore");
    expect(teamAuthorName(undefined)).toBe("HighScore");
    expect(teamAuthorName("   ")).toBe("HighScore");
    expect(teamAuthorName(42)).toBe("HighScore");
  });

  it("explains a failed connection and preserves server guidance", () => {
    expect(replyErrorMessage(new TypeError("Failed to fetch"))).toContain("Check your connection");
    expect(replyErrorMessage(new ApiError("FORBIDDEN", "Stop impersonating", 403))).toBe(
      "Stop impersonating",
    );
  });

  it("knows who wrote last", () => {
    expect(teamWroteLast(thread("a"))).toBe(false);
    expect(teamWroteLast(thread("a", [message(true)]))).toBe(true);
    expect(teamWroteLast(thread("a", [message(true), message(false)]))).toBe(false);
  });

  it("words the You page row", () => {
    expect(youFeedbackSummary([thread("a")])).toBe("1 sent");
    expect(youFeedbackSummary([thread("a"), thread("b", [message(true)])])).toBe(
      "2 sent · HighScore replied",
    );
    expect(youFeedbackSummary([thread("direct", [message(true)])])).toBe("HighScore replied");
    expect(youFeedbackSummary([thread("direct", [message(true), message(false)])])).toBe(
      "Messages from HighScore",
    );
  });

  it("allows images alone and caps text at 2,000 characters", () => {
    expect(canSendReply("   ")).toBe(false);
    expect(canSendReply("   ", 1)).toBe(true);
    expect(canSendReply("x".repeat(2001), 1)).toBe(false);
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
