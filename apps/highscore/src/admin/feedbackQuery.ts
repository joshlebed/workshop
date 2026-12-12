// The dashboard's "new feedback" shortcut and preview share the same first page.
// Every list under `adminFeedbackQueryKey` must be an infinite query because
// the status mutation rewrites them all in place by their `pages`.

import { useInfiniteQuery } from "@tanstack/react-query";
import type { FeedbackFilter, FeedbackSort } from "@workshop/shared/feedback";
import { adminFeedbackQueryKey, fetchAdminFeedback } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";

/** `filter: null` lists every status. */
export function useAdminFeedbackList(
  filter: FeedbackFilter,
  sort: FeedbackSort,
  options: { enabled?: boolean } = {},
) {
  const { token } = useAuth();
  return useInfiniteQuery({
    queryKey: [...adminFeedbackQueryKey, filter ?? "all", sort] as const,
    queryFn: ({ pageParam }) => fetchAdminFeedback(token, { filter, sort }, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset,
    enabled: Boolean(token) && (options.enabled ?? true),
  });
}
