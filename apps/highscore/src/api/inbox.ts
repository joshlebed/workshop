// The pokes v2 inbox (docs/highscore-pokes-v2.md, "Inbox"). The rows come
// from `GET /v1/inbox`; the home badge rides on `GET /v1/games`
// (`inboxUnread`), so it costs no request of its own.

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
