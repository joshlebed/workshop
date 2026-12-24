// Which commit is this bundle built from? Every production path names it in a
// variable the platform sets itself, so no workflow, `eas.json` or app config
// change is needed (`eas.json` and `extra` feed the iOS fingerprint: a commit
// there would cut a native build on every merge).
//
// - EAS Build (the bundle embedded in the binary): EAS_BUILD_GIT_COMMIT_HASH
// - Cloudflare Pages (web):                        CF_PAGES_COMMIT_SHA
// - GitHub Actions (`eas update`, CI bundles):     GITHUB_SHA
//
// `metro.config.js` copies it to EXPO_PUBLIC_COMMIT_SHA, which Expo inlines
// into the bundle; the transform cache is keyed on the value. Anywhere else (a
// laptop, a sandbox) the checkout may be dirty, so the commit stays unknown
// rather than guessed. `src/lib/buildInfo.ts` reads it.

const SOURCES = ["EAS_BUILD_GIT_COMMIT_HASH", "CF_PAGES_COMMIT_SHA", "GITHUB_SHA"];

/** Set `env.EXPO_PUBLIC_COMMIT_SHA` from the build platform, or remove it when unknown. */
function exposeBuildCommit(env) {
  const commit = [...SOURCES, "EXPO_PUBLIC_COMMIT_SHA"]
    .map((name) => env[name]?.trim().toLowerCase())
    .find((value) => /^[0-9a-f]{40}$/.test(value ?? ""));
  if (commit) env.EXPO_PUBLIC_COMMIT_SHA = commit;
  else delete env.EXPO_PUBLIC_COMMIT_SHA;
}

module.exports = { exposeBuildCommit };
