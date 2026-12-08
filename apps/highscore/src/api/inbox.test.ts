import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@workshop/api-client/api", () => ({ apiRequest: vi.fn() }));

import { inboxQueryKey, refreshInboxAfterPost } from "./inbox";

describe("refreshInboxAfterPost", () => {
  const clients: QueryClient[] = [];
  afterEach(() => {
    for (const c of clients) c.clear();
  });

  it("refetches an inbox that is still mounted under the game detail", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(queryClient);
    const fetchInbox = vi
      .fn()
      .mockResolvedValueOnce({ items: [{ id: "c1", played: false }] })
      .mockResolvedValueOnce({ items: [{ id: "c1", played: true }] });
    // The inbox screen's observer: mounted, fresh (default staleTime), so a
    // plain back navigation would show the cached, unplayed row.
    const observer = new QueryObserver(queryClient, {
      queryKey: inboxQueryKey,
      queryFn: fetchInbox,
      staleTime: 30_000,
    });
    const unsubscribe = observer.subscribe(() => {});
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));

    await refreshInboxAfterPost(queryClient);

    expect(fetchInbox).toHaveBeenCalledTimes(2);
    expect(queryClient.getQueryData(inboxQueryKey)).toEqual({
      items: [{ id: "c1", played: true }],
    });
    unsubscribe();
  });

  it("only marks an unmounted inbox stale, without a request", async () => {
    const queryClient = new QueryClient();
    clients.push(queryClient);
    queryClient.setQueryData(inboxQueryKey, { items: [] });

    await refreshInboxAfterPost(queryClient);

    expect(queryClient.getQueryState(inboxQueryKey)?.isInvalidated).toBe(true);
  });
});
