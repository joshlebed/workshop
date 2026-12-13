import { describe, expect, it } from "vitest";
import { attentionItems } from "./today";

describe("attentionItems", () => {
  it("is empty when nothing waits or nothing is known yet", () => {
    expect(attentionItems({ newFeedback: 0, serverErrors: 0 })).toEqual([]);
    expect(attentionItems({ newFeedback: null, serverErrors: null })).toEqual([]);
  });

  it("lists server errors first, then feedback, each pointing at its section", () => {
    const items = attentionItems({ newFeedback: 3, serverErrors: 12 });
    expect(items.map((i) => [i.key, i.section, i.tone])).toEqual([
      ["errors", "health", "danger"],
      ["feedback", "feedback", "spotlight"],
    ]);
  });

  it("uses the singular for one", () => {
    const [errors, feedback] = attentionItems({ newFeedback: 1, serverErrors: 1 });
    expect(errors?.text).toBe("server error in the last 24 hours");
    expect(feedback?.text).toBe("thread with the player last");
    expect(attentionItems({ newFeedback: 2, serverErrors: null })[0]?.text).toBe(
      "threads with the player last",
    );
  });
});
