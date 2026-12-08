// The pokes v2 inbox (docs/highscore-pokes-v2.md, "Inbox"). The rows come
// from `GET /v1/inbox`; the home badge rides on `GET /v1/games`
// (`inboxUnread`), so it costs no request of its own.

import type { QueryClient } from "@tanstack/react-query";
import { apiRequest } from "@workshop/api-client/api";
import type { InboxOpenedResponse, InboxResponse } from "@workshop/shared/games";

export const inboxQueryKey = ["inbox"] as const;

export function fetchInbox(token: string | null): Promise<InboxResponse> {
  return apiRequest<InboxResponse>({ method: "GET", path: "/v1/inbox", token });
}

/** Everything up to now is read: the home badge clears. */
export function markInboxOpened(token: string | null): Promise<InboxOpenedResponse> {
  return apiRequest<InboxOpenedResponse>({ method: "POST", path: "/v1/inbox/opened", token });
}

/**
 * A post can turn a challenge row into "Played" (both scores). The inbox
 * stays mounted under the game detail it opened, so mark it stale here and a
 * mounted inbox refetches at once; a later open refetches anyway.
 */
export function refreshInboxAfterPost(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: inboxQueryKey });
}
