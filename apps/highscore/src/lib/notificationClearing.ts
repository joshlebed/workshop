// Which delivered HighScore notifications to take off the lock screen and out
// of Notification Center (pokes v2, docs/highscore-pokes-v2.md, "Push"). Pure
// so the rule is testable; `src/hooks/useNotificationClearing.ts` reads the
// presented notifications and dismisses what this returns.
//
// Every push carries `data.kind` (apps/backend/src/lib/nudges.ts and
// jobs/playReminders.ts):
//   nudge        a poke: seen its job once the app is open. Clear.
//   reminder     the daily play reminder: same. Clear.
//   challenge    clear once the player has posted that game for that day,
//                or when its day (`periodKey`) is before today. An unplayed
//                challenge for today stays: it is still something to do.
//   anything else (friend requests, link joins, accepted requests, pushes
//                sent before `kind` existed, unknown kinds): leave it.

export interface PresentedNotification {
  /** The notification request's identifier (what dismissing takes). */
  id: string;
  /** The push's `data` (on iOS, the payload's `body`); null when absent. */
  data: Record<string, unknown> | null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * The ids to dismiss. `today` is the local day key (`YYYY-MM-DD`, the same
 * shape as `periodKey`); `playedToday` holds the game ids the player has a
 * score for on `today`.
 */
export function notificationsToClear(
  presented: readonly PresentedNotification[],
  today: string,
  playedToday: ReadonlySet<string>,
): string[] {
  const ids: string[] = [];
  for (const n of presented) {
    const kind = str(n.data?.kind);
    if (kind === "nudge" || kind === "reminder") {
      ids.push(n.id);
      continue;
    }
    if (kind !== "challenge") continue;
    const periodKey = str(n.data?.periodKey);
    const gameId = str(n.data?.gameId);
    // A challenge without a day can't be judged: leave it.
    if (!periodKey) continue;
    if (periodKey < today) {
      ids.push(n.id);
      continue;
    }
    if (periodKey === today && gameId && playedToday.has(gameId)) ids.push(n.id);
  }
  return ids;
}
