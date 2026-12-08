// Pokes v2: take delivered pokes, play reminders and finished challenges off
// the lock screen and out of Notification Center (rule:
// src/lib/notificationClearing.ts). Runs when the app comes to the front and
// right after a score post. Every path swallows its errors and runs off the
// render path: clearing must never throw into the app or delay launch.

import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { GamesResponse } from "@workshop/shared/games";
import { useEffect } from "react";
import { AppState } from "react-native";
import { localDateKey } from "../games/lib/gameDate";
import { notificationsToClear } from "../lib/notificationClearing";
import {
  dismissNotifications,
  getPresentedNotifications,
  isPushSupported,
} from "../lib/pushNotifications";

/**
 * The games the player has posted on `today`, from the Games home's cached
 * `GET /v1/games` (never a request of its own). Null when that list is not
 * in the cache yet.
 */
function playedTodayFromCache(queryClient: QueryClient, today: string): Set<string> | null {
  const data = queryClient.getQueryData<GamesResponse>(queryKeys.games.mine(today));
  if (!data) return null;
  return new Set(
    data.games
      .filter((g) => g.standings.periodKey === today && g.standings.viewerHasPlayed)
      .map((g) => g.gameId),
  );
}

async function clearDelivered(today: string, playedToday: ReadonlySet<string>): Promise<void> {
  try {
    const ids = notificationsToClear(await getPresentedNotifications(), today, playedToday);
    if (ids.length > 0) await dismissNotifications(ids);
  } catch {
    /* best effort */
  }
}

/** After a score post: the posted game counts as played even before the list refetches. */
export function clearNotificationsAfterPost(
  queryClient: QueryClient,
  post: { gameId: string; periodKey: string },
): void {
  if (!isPushSupported()) return;
  const today = localDateKey();
  const played = playedTodayFromCache(queryClient, today) ?? new Set<string>();
  if (post.periodKey === today) played.add(post.gameId);
  void clearDelivered(today, played);
}

/**
 * On mount (launch, sign-in) and on every return to the foreground, which a
 * notification tap also is, clearing from the cached list. And whenever
 * today's games list is refreshed (the cold-launch fetch, pull to refresh, a
 * post), again from the fresh list: the cached one can be missing or stale
 * (a score posted from another device). All local; no request of its own.
 */
export function useClearNotificationsOnForeground(enabled: boolean): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || !isPushSupported()) return;
    const run = () => {
      const today = localDateKey();
      void clearDelivered(today, playedTodayFromCache(queryClient, today) ?? new Set());
    };
    const first = setTimeout(run, 0);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") run();
    });
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      if (AppState.currentState !== "active") return;
      const key = JSON.stringify(queryKeys.games.mine(localDateKey()));
      if (JSON.stringify(event.query.queryKey) === key) run();
    });
    return () => {
      clearTimeout(first);
      sub.remove();
      unsubscribe();
    };
  }, [enabled, queryClient]);
}
