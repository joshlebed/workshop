import { describe, expect, it } from "vitest";
import { exposeBuildCommit } from "../../build-commit";

const A = "a".repeat(40);
const B = "b".repeat(40);

function commitFor(env: Record<string, string | undefined>) {
  exposeBuildCommit(env);
  return env.EXPO_PUBLIC_COMMIT_SHA;
}

describe("exposeBuildCommit", () => {
  it.each(["EAS_BUILD_GIT_COMMIT_HASH", "CF_PAGES_COMMIT_SHA", "GITHUB_SHA"])(
    "reads the commit from %s, over a value set earlier",
    (name) => {
      expect(commitFor({ [name]: A, EXPO_PUBLIC_COMMIT_SHA: B })).toBe(A);
    },
  );

  it("keeps an explicit commit for a manual build", () => {
    expect(commitFor({ EXPO_PUBLIC_COMMIT_SHA: A })).toBe(A);
  });

  it("leaves the commit unset when nothing names a real one", () => {
    expect(commitFor({})).toBeUndefined();
    const env = { GITHUB_SHA: "", CF_PAGES_COMMIT_SHA: "main", EXPO_PUBLIC_COMMIT_SHA: "dev" };
    expect(commitFor(env)).toBeUndefined();
    expect("EXPO_PUBLIC_COMMIT_SHA" in env).toBe(false);
  });
});
