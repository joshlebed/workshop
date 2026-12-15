import { ApiError } from "@workshop/api-client/apiError";
import { FEEDBACK_MAX_LENGTH } from "@workshop/shared/feedback";
import { describe, expect, it } from "vitest";
import {
  buildRequestKey,
  buildSendFailure,
  canSendFeedback,
  feedbackBuildRequest,
  feedbackCounter,
  feedbackImageErrorMessage,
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
    expect(feedbackScreenLabel("/profile")).toBe("Profile");
    expect(feedbackScreenLabel("/admin")).toBe("Admin dashboard");
    expect(feedbackScreenLabel("/inbox")).toBeNull();
  });
});

describe("canSendFeedback", () => {
  it("accepts text or uploaded images when nothing is in flight", () => {
    expect(canSendFeedback("hi", false)).toBe(true);
    expect(canSendFeedback("  \n ", false)).toBe(false);
    expect(canSendFeedback("", false)).toBe(false);
    expect(canSendFeedback("", false, false, 1)).toBe(true);
    expect(canSendFeedback("", false, true, 1)).toBe(false);
    expect(canSendFeedback("hi", true)).toBe(false);
  });

  it("waits for an image that is still uploading", () => {
    expect(canSendFeedback("hi", false, true)).toBe(false);
    expect(canSendFeedback("hi", false, false)).toBe(true);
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

describe("feedbackBuildRequest", () => {
  it("allows a verified fix PR by default and reserves merging for later approval", () => {
    const request = feedbackBuildRequest(["a"], "");
    expect(feedbackBuildRequest(["a"], "  \n ")).toEqual(request);
    expect(request.intent).toBe("fix");
    expect(request.comment).toContain("Investigate the reported issue");
    expect(request.comment).toContain(
      "If a fix is warranted, implement it, verify it, and open a PR",
    );
    expect(request.comment).toContain("Otherwise, explain your findings");
    expect(request.comment).toContain(
      "Do not merge until the operator explicitly approves it in this task after the PR opens",
    );
  });

  it("passes an operator's instruction and only the selected IDs", () => {
    expect(feedbackBuildRequest(["b", "a"], "  Check the recap.  ")).toEqual({
      feedbackIds: ["b", "a"],
      intent: "fix",
      comment: "Check the recap.",
    });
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

describe("feedbackImageErrorMessage", () => {
  it("names the reason in a few words", () => {
    const refused = (code: string) => new ApiError("VALIDATION", "x", 400, { code });
    expect(feedbackImageErrorMessage(refused("IMAGE_TOO_LARGE"))).toBe(
      "Image too large (max 3 MB)",
    );
    expect(feedbackImageErrorMessage(refused("IMAGE_INVALID"))).toBe("Use a PNG or JPEG");
    expect(feedbackImageErrorMessage(new ApiError("RATE_LIMITED", "x", 429))).toBe(
      "Image limit reached for today",
    );
    expect(feedbackImageErrorMessage(new TypeError("Failed to fetch"))).toBe("Couldn't add image");
  });
});

describe("buildSendFailure", () => {
  const api = (status: number, code?: string) =>
    new ApiError("INTERNAL", "x", status, code ? { code } : undefined);

  it("locks Send whenever Niteshift may have started a task", () => {
    expect(buildSendFailure(api(502, "NITESHIFT_OUTCOME_UNKNOWN"))).toBe("uncertain");
    expect(buildSendFailure(api(409, "BUILD_OUTCOME_UNKNOWN"))).toBe("uncertain");
    expect(buildSendFailure(api(409, "BUILD_IN_PROGRESS"))).toBe("uncertain");
    expect(buildSendFailure(api(504))).toBe("uncertain");
    expect(buildSendFailure(new TypeError("Network request failed"))).toBe("uncertain");
  });

  it("allows the same send again only after a confirmed refusal", () => {
    expect(buildSendFailure(api(502, "NITESHIFT_NOT_ACCEPTED"))).toBe("retryable");
    expect(buildSendFailure(api(409, "REQUEST_KEY_MISMATCH"))).toBe("stale");
    expect(buildSendFailure(api(409, "BUILD_NOT_CONFIGURED"))).toBe("other");
    expect(buildSendFailure(api(400))).toBe("other");
  });
});
