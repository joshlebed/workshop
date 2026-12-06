import { ApiError } from "@workshop/api-client/apiError";
import { FEEDBACK_MAX_LENGTH } from "@workshop/shared/feedback";
import { describe, expect, it } from "vitest";
import {
  canSendFeedback,
  feedbackContextLine,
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

describe("feedbackContextLine", () => {
  it("names the screen, the day, the version and the platform", () => {
    expect(
      feedbackContextLine({
        context: { screen: "/games/[id]", gameTitle: "Wordle", periodKey: "2026-12-06" },
        version: "1.3.0",
        os: "ios",
      }),
    ).toBe("Sent with it: Wordle board, 2026-12-06 · v1.3.0 · iOS");
    expect(feedbackContextLine({ context: { screen: "/" }, version: "1.3.0", os: "web" })).toBe(
      "Sent with it: Games home · v1.3.0 · Web",
    );
  });

  it("leaves out what it does not know", () => {
    expect(
      feedbackContextLine({ context: { screen: "/admin" }, version: null, os: "android" }),
    ).toBe("Sent with it: Android");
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
      "That's today's limit for feedback. Try again tomorrow.",
    );
    expect(feedbackSendErrorMessage(new ApiError("VALIDATION", "invalid request", 400))).toBe(
      "That couldn't be sent. Shorten it and try again.",
    );
    expect(feedbackSendErrorMessage(new TypeError("Failed to fetch"))).toBe(
      "Couldn't send. Check your connection and try again.",
    );
    expect(feedbackSendErrorMessage(new ApiError("INTERNAL", "boom", 500))).toBe(
      "Couldn't send. Check your connection and try again.",
    );
  });
});
