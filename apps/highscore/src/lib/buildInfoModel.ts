// Pure rules behind `buildInfo.ts`, kept apart so they test without Expo.

const SHORT_COMMIT_LENGTH = 7;

export interface BuildInfo {
  version: string | null;
  /** Full 40-character commit of the running JS. */
  commit: string | null;
  /** EAS update running now; for an embedded launch, the binary's own bundle. */
  updateId: string | null;
  /** True when the JS is the one that shipped inside the binary. */
  embedded: boolean;
  /** "iOS 27.0", "Web". */
  platform: string;
}

export function makeBuildInfo(input: {
  version: string | null | undefined;
  commit: string | null | undefined;
  updateId: string | null | undefined;
  embedded: boolean;
  os: string;
  osVersion: string | null;
}): BuildInfo {
  const native = input.os !== "web";
  const os = platformName(input.os);
  return {
    version: input.version || null,
    commit: input.commit || null,
    updateId: (native && input.updateId) || null,
    embedded: native && input.embedded,
    platform: input.osVersion ? `${os} ${input.osVersion}` : os,
  };
}

function platformName(os: string): string {
  return os === "ios" ? "iOS" : os === "web" ? "Web" : os;
}

export function shortCommit(commit: string): string {
  return commit.slice(0, SHORT_COMMIT_LENGTH);
}

/** The Profile footer: "v1.4.0 · 8b4d430", with whichever parts are known. */
export function buildLabel(info: BuildInfo): string {
  const parts = [info.version && `v${info.version}`, info.commit && shortCommit(info.commit)];
  return parts.filter(Boolean).join(" · ") || "Build details";
}

/** What tapping the footer copies: one labelled line per known fact. */
export function buildDetails(info: BuildInfo): string {
  return [
    info.version ? `HighScore ${info.version}` : "HighScore",
    `Commit: ${info.commit ?? "unknown"}`,
    info.updateId
      ? `Update: ${info.updateId}${info.embedded ? " (included with the app)" : ""}`
      : null,
    `Platform: ${info.platform}`,
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/** The part of a feedback report that names the build; unknown parts are left out. */
export function buildFeedbackFields(info: BuildInfo): { commitSha?: string; updateId?: string } {
  return {
    ...(info.commit ? { commitSha: info.commit } : {}),
    ...(info.updateId ? { updateId: info.updateId } : {}),
  };
}
