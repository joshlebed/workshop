// The build that is actually running: app version, commit and EAS update. The
// binary version alone can't tell an old JS update from a new one. The Profile
// footer shows and copies it, and every new feedback report carries it.
//
// Anything unknown is null, never a placeholder: a local build has no commit
// (`build-commit.js`), and the web has no EAS update.

import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { Platform } from "react-native";
import { type BuildInfo, makeBuildInfo } from "./buildInfoModel";

function readBuildInfo(): BuildInfo {
  return makeBuildInfo({
    // `appVersion` runtime policy: the runtime version is the binary's version.
    // Empty, not null, on the web.
    version: Updates.runtimeVersion || Constants.expoConfig?.version,
    commit: process.env.EXPO_PUBLIC_COMMIT_SHA,
    updateId: Updates.updateId,
    embedded: Updates.isEmbeddedLaunch === true,
    os: Platform.OS,
    osVersion: Platform.OS === "web" ? null : String(Platform.Version),
  });
}

/** Constant for the life of the JS bundle, so read once. */
export const BUILD_INFO: BuildInfo = readBuildInfo();
