// Run something once each time the app comes back from the background
// (`createForegroundDetector`). Native only: on web react-query already
// refetches on tab focus and the home polls.

import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import { createForegroundDetector } from "../lib/foreground";

export function useOnForeground(run: () => void, enabled = true): void {
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (!enabled || Platform.OS === "web") return;
    const cameBack = createForegroundDetector();
    const sub = AppState.addEventListener("change", (state) => {
      if (cameBack(state)) runRef.current();
    });
    return () => sub.remove();
  }, [enabled]);
}
