// Query options for the pokes v2 reads whose timing matters, kept pure so a
// test can drive them through react-query's own observer.

import type { QueryKey } from "@tanstack/react-query";

/** Cache key for the challenge menu of one game and day. */
export function challengeCandidatesKey(gameId: string, periodKey: string) {
  return ["games", "challenge-candidates", gameId, periodKey] as const;
}
/**
 * The challenge menu: one read per open. Always stale, so enabling the query
 * as the sheet opens is the read (who has posted since changes by the
 * minute). A manual `refetch()` on open as well cancelled that read and sent
 * a second one whenever the menu had been open before.
 */
export function challengeMenuQueryOptions<T, K extends QueryKey>(input: {
  queryKey: K;
  queryFn: () => Promise<T>;
  open: boolean;
}) {
  return {
    queryKey: input.queryKey,
    queryFn: input.queryFn,
    enabled: input.open,
    staleTime: 0,
  };
}

/**
 * The inbox screen: read on every visit, cached rows or not. The screen marks
 * the inbox opened only after a read made for this visit
 * (`isFetchedAfterMount`), so a reopen inside the default 30s stale time used
 * to make no read and never mark it.
 */
export function inboxQueryOptions<T, K extends QueryKey>(input: {
  queryKey: K;
  queryFn: () => Promise<T>;
  enabled: boolean;
}) {
  return {
    queryKey: input.queryKey,
    queryFn: input.queryFn,
    enabled: input.enabled,
    refetchOnMount: "always" as const,
  };
}
