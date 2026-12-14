// The inbox (root CLAUDE.md → "The pokes v2 inbox is a read"). The rows come
// from `GET /v1/inbox`; the home badge rides on `GET /v1/games`
// (`inboxUnread`), so it costs no request of its own.

import { apiRequest } from "@workshop/api-client/api";
import type { InboxOpenedResponse, InboxResponse } from "@workshop/shared/games";
import { knownInboxItems } from "../games/lib/inbox";

export const inboxQueryKey = ["inbox"] as const;

/** Rows of a kind this client does not know are dropped here, before any screen draws them. */
export async function fetchInbox(token: string | null): Promise<InboxResponse> {
  const res = await apiRequest<InboxResponse>({ method: "GET", path: "/v1/inbox", token });
  return { ...res, items: knownInboxItems(res.items) };
}

/** Everything up to now is read: the home badge clears. */
export function markInboxOpened(token: string | null): Promise<InboxOpenedResponse> {
  return apiRequest<InboxOpenedResponse>({ method: "POST", path: "/v1/inbox/opened", token });
}
