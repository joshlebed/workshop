// "The app came back to the front", once per trip, from `AppState` changes.
// iOS also passes through `inactive` for things that never left the app (the
// permission dialog, Control Center, a notification banner pulled down), so
// only a return from `background` counts. Pure, so it is testable without
// React Native.

export type AppStateName = "active" | "background" | "inactive" | "unknown" | "extension";

/** Feed it every `AppState` change; it answers true once for each return from the background. */
export function createForegroundDetector(): (next: AppStateName | string) => boolean {
  let away = false;
  return (next) => {
    if (next === "background") {
      away = true;
      return false;
    }
    if (next === "active" && away) {
      away = false;
      return true;
    }
    return false;
  };
}
