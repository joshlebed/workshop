import { useEffect, useSyncExternalStore } from "react";
import { Linking, Platform } from "react-native";
import { peekUnhandledLink, subscribeUnhandledLink, takeUnhandledLink } from "../lib/unhandledLink";
import { useToast } from "../theme";
import { useAppReleaseNudge } from "./useAppRelease";

/**
 * Once the player is on the home screen, say that the link they opened has no
 * screen in this build, and offer the same address on the website (always the
 * newest build). The notice stays until it is used or dismissed: a timed toast
 * is easy to miss right after an app switch. The website itself has nothing
 * newer to offer, so there it only says the page doesn't exist.
 */
export function useUnhandledLinkNotice(onHome: boolean): void {
  const { showToast } = useToast();
  const updateAvailable = useAppReleaseNudge().kind === "available";
  const pending = useSyncExternalStore(
    subscribeUnhandledLink,
    peekUnhandledLink,
    peekUnhandledLink,
  );
  useEffect(() => {
    if (!onHome || !pending) return;
    const url = takeUnhandledLink();
    if (!url) return;
    if (Platform.OS === "web") {
      showToast({ message: "That page doesn’t exist." });
      return;
    }
    showToast({
      message: updateAvailable
        ? "This link needs a newer version of HighScore."
        : "This link doesn’t open in the app.",
      durationMs: 0,
      actionLabel: "Open in browser",
      // Safari itself, never an in-app browser sheet (operator rule). Opening our
      // own link from the app goes to Safari and does not come back into the app.
      onAction: () => {
        Linking.openURL(url).catch(() => {
          showToast({ message: "Couldn’t open the browser.", tone: "danger" });
        });
      },
    });
  }, [onHome, pending, showToast, updateAvailable]);
}
