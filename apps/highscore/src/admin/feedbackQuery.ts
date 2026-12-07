// The admin feedback list as one shared query: the Feedback section pages
// through it and the dashboard's home reads the same first page for its
// "new feedback" count and preview, so opening one warms the other. Every
// list under `adminFeedbackQueryKey` must be an infinite query: the status
// mutation rewrites them all in place by their `pages`.

import { useInfiniteQuery } from "@tanstack/react-query";
import type { FeedbackSort, FeedbackStatus } from "@workshop/shared/feedback";
import { adminFeedbackQueryKey, fetchAdminFeedback } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";

/** `status: null` lists every status. */
export function useAdminFeedbackList(
  status: FeedbackStatus | null,
  sort: FeedbackSort,
  options: { enabled?: boolean } = {},
) {
  const { token } = useAuth();
  return useInfiniteQuery({
    queryKey: [...adminFeedbackQueryKey, status ?? "all", sort] as const,
    queryFn: ({ pageParam }) => fetchAdminFeedback(token, { status, sort }, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset,
    enabled: Boolean(token) && (options.enabled ?? true),
  });
}
