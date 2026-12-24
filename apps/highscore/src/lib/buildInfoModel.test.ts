import { describe, expect, it } from "vitest";
import { buildDetails, buildFeedbackFields, buildLabel, makeBuildInfo } from "./buildInfoModel";

const commit = "8b4d430aa11bb22cc33dd44ee55ff66778899001";
const updateId = "019b4d43-0aa1-7bb2-8cc3-3dd44ee55ff6";
const ios = {
  version: "1.4.0",
  commit,
  updateId,
  embedded: false,
  os: "ios",
  osVersion: "27.0",
};

describe("build info", () => {
  it("names the version, commit and update of an OTA launch", () => {
    const info = makeBuildInfo(ios);
    expect(buildLabel(info)).toBe("v1.4.0 · 8b4d430");
    expect(buildDetails(info)).toBe(
      `HighScore 1.4.0\nCommit: ${commit}\nUpdate: ${updateId}\nPlatform: iOS 27.0`,
    );
    expect(buildFeedbackFields(info)).toEqual({ commitSha: commit, updateId });
  });

  it("marks the bundle that came with the app", () => {
    expect(buildDetails(makeBuildInfo({ ...ios, embedded: true }))).toContain(
      `Update: ${updateId} (included with the app)`,
    );
  });

  it("has no update on the web", () => {
    const info = makeBuildInfo({ ...ios, os: "web", osVersion: null, embedded: true });
    expect(buildDetails(info)).toBe(`HighScore 1.4.0\nCommit: ${commit}\nPlatform: Web`);
    expect(buildFeedbackFields(info)).toEqual({ commitSha: commit });
  });

  it("says what is unknown and sends no made-up values", () => {
    const info = makeBuildInfo({ ...ios, commit: undefined, updateId: null });
    expect(buildLabel(info)).toBe("v1.4.0");
    expect(buildDetails(info)).toBe("HighScore 1.4.0\nCommit: unknown\nPlatform: iOS 27.0");
    expect(buildFeedbackFields(info)).toEqual({});
    expect(buildLabel(makeBuildInfo({ ...ios, version: null, commit: "" }))).toBe("Build details");
  });
});
