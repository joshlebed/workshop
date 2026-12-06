import { ApiError } from "@workshop/api-client/apiError";
import { FEEDBACK_MAX_LENGTH } from "@workshop/shared/feedback";
import { describe, expect, it } from "vitest";
import {
  buildRequestKey,
  canSendFeedback,
  feedbackCounter,
  feedbackScreen,
  feedbackScreenLabel,
  feedbackSendErrorMessage,
} from "./feedback";

describe("feedbackScreen", () => {
  it("drops layout groups, so the Games home is /", () => {
    expect(feedbackScreen(["(tabs)"])).toBe("/");
    expect(feedbackScreen([])).toBe("/");
    expect(feedbackScreen(["games", "[id]"])).toBe("/games/[id]");
    expect(feedbackScreen(["friends", "[userId]", "versus"])).toBe("/friends/[userId]/versus");
  });
});

describe("feedbackScreenLabel", () => {
  it("names the main screens and nothing else", () => {
    expect(feedbackScreenLabel("/")).toBe("Games home");
    expect(feedbackScreenLabel("/games/[id]", "Wordle")).toBe("Wordle board");
    expect(feedbackScreenLabel("/games/[id]")).toBe("Game board");
    expect(feedbackScreenLabel("/friends")).toBe("Friends");
    expect(feedbackScreenLabel("/profile")).toBe("You page");
    expect(feedbackScreenLabel("/admin")).toBeNull();
  });
});

describe("canSendFeedback", () => {
  it("needs text and no send in flight", () => {
    expect(canSendFeedback("hi", false)).toBe(true);
    expect(canSendFeedback("  \n ", false)).toBe(false);
    expect(canSendFeedback("", false)).toBe(false);
    expect(canSendFeedback("hi", true)).toBe(false);
  });
});

describe("feedbackCounter", () => {
  it("appears only near the limit", () => {
    expect(feedbackCounter("short")).toBeNull();
    expect(feedbackCounter("x".repeat(FEEDBACK_MAX_LENGTH - 201))).toBeNull();
    expect(feedbackCounter("x".repeat(FEEDBACK_MAX_LENGTH - 50))).toBe("1,950 / 2,000");
    expect(feedbackCounter("x".repeat(FEEDBACK_MAX_LENGTH))).toBe("2,000 / 2,000");
  });
});

describe("feedbackSendErrorMessage", () => {
  it("explains the daily limit and a refused text, and blames the connection otherwise", () => {
    expect(feedbackSendErrorMessage(new ApiError("RATE_LIMITED", "rate limit exceeded", 429))).toBe(
      "Daily limit reached. Try again tomorrow.",
    );
    expect(feedbackSendErrorMessage(new ApiError("VALIDATION", "invalid request", 400))).toBe(
      "Couldn't send. Try shortening it.",
    );
    expect(feedbackSendErrorMessage(new TypeError("Failed to fetch"))).toBe(
      "Couldn't send. Check your connection.",
    );
    expect(feedbackSendErrorMessage(new ApiError("INTERNAL", "boom", 500))).toBe(
      "Couldn't send. Check your connection.",
    );
  });
});

describe("buildRequestKey", () => {
  it("changes with the selection, its order and the instruction, not with edge whitespace", () => {
    const key = buildRequestKey(["a", "b"], "Do it");
    expect(buildRequestKey(["a", "b"], "  Do it \n")).toBe(key);
    expect(buildRequestKey(["b", "a"], "Do it")).not.toBe(key);
    expect(buildRequestKey(["a"], "Do it")).not.toBe(key);
    expect(buildRequestKey(["a", "b"], "Do it now")).not.toBe(key);
    // An id cannot be mistaken for part of the comment.
    expect(buildRequestKey(["a"], "b")).not.toBe(buildRequestKey(["a", "b"], ""));
  });
});
