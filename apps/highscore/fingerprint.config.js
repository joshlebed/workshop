// @expo/fingerprint only hashes `<project>/patches` (patch-package). This repo's
// native patches are pnpm `patchedDependencies` in the repo-root `patches/`, which
// the default sources never read: a patch to native code would not move the iOS
// fingerprint, so testflight-highscore.yml would skip the build and the fix would
// never ship. Hash the root directory too.
const config = {
  extraSources: [
    {
      type: "dir",
      filePath: "../../patches",
      reasons: ["pnpm patchedDependencies (repo-root patches/)"],
    },
  ],
};

module.exports = config;
