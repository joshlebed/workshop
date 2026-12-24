// One notification ask at a time. HighScore has two places that offer
// notifications on their own: the "daily nudge?" sheet after a post
// (`PlayReminderPrompt`) and the inbox's "turn on" card
// (`PokeAlertsInvite`). A player who has just seen one must not meet the
// other straight after, so each records here that it was shown and checks the
// other's last appearance:
//
//   - in this app session: module state below (per launch, about this device
//     and the person holding it, so it is not reset when the account changes);
//   - across sessions and devices: `NOTIFICATION_ASK_QUIET_MS` since the time
//     the other ask's `user_flags` entry carries.
//
// The Notifications screen is not an ask: the player went there.

/** How long after one ask the other stays away. */
export const NOTIFICATION_ASK_QUIET_MS = 24 * 60 * 60 * 1000;

let shownThisSession = false;

/** An ask of ours was put on screen in this app session. */
export function noteNotificationAskShown(): void {
  shownThisSession = true;
}

export function notificationAskShownThisSession(): boolean {
  return shownThisSession;
}

/** Tests only. */
export function resetNotificationAsksForTest(): void {
  shownThisSession = false;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/**
 * The newest ISO time in a `user_flags` value among `keys`, as epoch ms; null
 * when it has none (never asked, or a value this client cannot read).
 */
export function flagTime(value: unknown, keys: readonly string[]): number | null {
  if (!isRecord(value)) return null;
  let newest: number | null = null;
  for (const key of keys) {
    const raw = value[key];
    if (typeof raw !== "string") continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && (newest === null || ms > newest)) newest = ms;
  }
  return newest;
}

/** True while `at` (epoch ms, null = never) is inside the quiet window before `now`. */
export function withinAskQuietWindow(at: number | null, now: number): boolean {
  return at !== null && now - at < NOTIFICATION_ASK_QUIET_MS;
}
