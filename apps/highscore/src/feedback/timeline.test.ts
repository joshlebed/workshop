import type { PlayerMessage } from "@workshop/shared/feedback";
import { describe, expect, it } from "vitest";
import { dayLabel, findInThread, posts, snippet, timeline } from "./timeline";

const report = { id: "report", createdAt: "2026-12-11T23:58:00", body: "New board", images: ["a"] };
function message(id: string, createdAt: string, adminName?: string): PlayerMessage {
  return { id, createdAt, body: id, fromAdmin: !!adminName, ...(adminName && { adminName }) };
}

describe("feedback timeline", () => {
  it("shares one stamp across consecutive player messages but breaks on local midnight, author and five minutes", () => {
    const { rows } = timeline(
      posts(report, [
        message("a", "2026-12-11T23:59:00"),
        message("b", "2026-12-12T00:01:00"),
        message("c", "2026-12-12T00:02:00", "Josh"),
        message("d", "2026-12-12T00:03:00", "Josh"),
        message("e", "2026-12-12T00:04:00", "Sam"),
        message("f", "2026-12-12T00:09:00", "Sam"),
      ]),
    );
    expect(rows.filter((r) => r.day).map((r) => r.message.id)).toEqual(["report", "b"]);
    expect(rows.filter((r) => r.start).map((r) => r.message.id)).toEqual([
      "report",
      "b",
      "c",
      "e",
      "f",
    ]);
    expect(rows.filter((r) => r.end).map((r) => r.message.id)).toEqual(["a", "b", "d", "e", "f"]);
  });

  it("keeps photo positions across the report, captions and image-only messages", () => {
    const { rows, photos } = timeline(
      posts(report, [
        message("text", "2026-12-12T09:00:00"),
        { ...message("two", "2026-12-12T09:05:00", "Josh"), images: ["b", "c"] },
        { ...message("one", "2026-12-12T09:06:00"), body: "", images: ["d"] },
      ]),
    );
    expect(photos).toEqual(["a", "b", "c", "d"]);
    expect(rows.map((r) => r.offset)).toEqual([0, 1, 1, 3]);
  });

  it("uses calendar days across a year boundary", () => {
    const now = new Date(2027, 0, 1, 0, 1);
    expect(dayLabel(new Date(2026, 11, 31, 23, 59), now)).toBe("Yesterday");
    expect(dayLabel(now, now)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 30), now)).toContain("2026");
  });

  it("finds the newest matching public message, including older replies and direct chats", () => {
    const thread = {
      id: report.id,
      feedback: report,
      messages: [
        message("board update", "2026-12-12T01:00:00", "Josh"),
        message("Thanks", "2026-12-12T01:01:00"),
      ],
      canReply: true,
      updatedAt: "2026-12-12T01:01:00",
    };
    expect(findInThread(thread, " BoaRd ")?.id).toBe("board update");
    expect(findInThread(thread, "new")?.id).toBe("report");
    expect(findInThread({ ...thread, feedback: null }, "update")?.id).toBe("board update");
    expect(findInThread(thread, "  ")).toBeUndefined();
    expect(findInThread(thread, "missing")).toBeUndefined();
    expect(snippet(`${"a".repeat(90)}found\nthis`, "found")).toBe(`…${"a".repeat(18)}found this`);
  });
});
