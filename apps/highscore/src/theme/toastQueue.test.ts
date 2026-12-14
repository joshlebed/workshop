import { describe, expect, it } from "vitest";
import { currentToasts, duration, enqueue, interactive, type Toast } from "./toastQueue";

function post(id: number, scope = String(id)): Toast {
  return { id, tone: "success", message: "Score added", score: { scope, title: "MapTap" } };
}
const choice: Toast = {
  id: 10,
  message: "Same result as yesterday",
  actionLabel: "Undo",
  onAction: () => {},
  durationMs: 8000,
};
const failure: Toast = {
  id: 11,
  tone: "danger",
  message: "Couldn't save",
  actionLabel: "Retry",
  onAction: () => {},
  durationMs: 0,
};

describe("toast queue", () => {
  it("folds five posts into one touch-through confirmation and ignores a duplicate", () => {
    let queue: Toast[] = [];
    for (let i = 1; i <= 5; i++) queue = enqueue(queue, post(i));
    expect(enqueue(queue, post(6, "2"))).toEqual(queue);
    expect(queue).toMatchObject([{ message: "5 scores added" }]);
    expect(duration(post(1))).toBe(1600);
    expect(interactive(post(1))).toBe(false);
  });

  it("never stacks repeated copies or replays them behind a choice", () => {
    const copy = { id: 1, message: "Invite link copied" };
    expect(enqueue([copy], { ...copy, id: 2 })).toEqual([copy]);
    expect(duration(copy)).toBe(5000);
    const queue = enqueue([copy], choice);
    expect(enqueue(queue, post(2))).toEqual([choice]);
    expect(enqueue(queue, copy)).toEqual([choice]);
  });

  it("prioritizes independent drafts even with identical errors, then resumes the choice", () => {
    const second = { ...failure, id: 12 };
    const queue = enqueue(enqueue([choice], failure), second);
    expect(queue).toEqual([failure, second, choice]);
    expect(enqueue(queue, post(4))).toEqual(queue);
    expect(duration(failure)).toBe(0);
    expect(duration(choice)).toBe(8000);
    expect(interactive(failure)).toBe(true);
  });

  it("drops a superseded action immediately, even when another game is in front", () => {
    let current = true;
    const old = { ...failure, isCurrent: () => current };
    const queue = enqueue([old], choice);
    current = false;
    expect(currentToasts(queue)).toEqual([choice]);
    expect(enqueue([old], post(1))).toMatchObject([{ message: "Score added" }]);
    expect(enqueue(enqueue([], post(1)), failure)).toEqual([failure]);
  });
});
