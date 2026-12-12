import { describe, expect, it } from "vitest";
import { parseTaskId } from "./feedbackDesk";

describe("feedback task links", () => {
  it.each([
    " task_int_scoreboard ",
    "https://niteshift.dev/t/task_int_scoreboard",
    "https://niteshift.dev/repo/joshlebed/workshop/task_int_scoreboard?panel=files#review",
  ])("uses only the task ID from %s", (value) => {
    expect(parseTaskId(value)).toBe("task_int_scoreboard");
  });
  it.each([
    "https://niteshift.dev.example/t/task_int_scoreboard",
    "https://niteshift.dev/t/task_int_scoreboard/other",
    "https://niteshift.dev/?task_int_scoreboard",
    "task_int_scoreboard/../../",
    "",
  ])("rejects %s", (value) => {
    expect(parseTaskId(value)).toBeUndefined();
  });
});
