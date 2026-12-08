import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { challengeMenuQueryOptions, inboxQueryOptions } from "./pokesQueries";

const settle = () => new Promise((r) => setTimeout(r, 0));
// The app's defaults (src/lib/query.ts): 30s stale time.
const client = () =>
  new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });

describe("challengeMenuQueryOptions", () => {
  const key = ["games", "challenge-candidates", "g1", "2026-12-08"] as const;

  async function openMenu(qc: QueryClient, queryFn: () => Promise<unknown>) {
    const observer = new QueryObserver(
      qc,
      challengeMenuQueryOptions({ queryKey: key, queryFn, open: false }),
    );
    const unsubscribe = observer.subscribe(() => {});
    observer.setOptions(challengeMenuQueryOptions({ queryKey: key, queryFn, open: true }));
    await settle();
    return () => {
      observer.setOptions(challengeMenuQueryOptions({ queryKey: key, queryFn, open: false }));
      unsubscribe();
    };
  }

  it("reads once when the menu opens over rows cached a minute ago", async () => {
    const qc = client();
    qc.setQueryData(key, { withGame: [] }, { updatedAt: Date.now() - 60_000 });
    const queryFn = vi.fn(async () => ({ withGame: [] }));
    await openMenu(qc, queryFn);
    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it("reads once on every open, even inside the default stale time", async () => {
    const qc = client();
    const queryFn = vi.fn(async () => ({ withGame: [] }));
    const close = await openMenu(qc, queryFn);
    close();
    await openMenu(qc, queryFn);
    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it("reads nothing while closed", async () => {
    const qc = client();
    const queryFn = vi.fn(async () => ({}));
    const observer = new QueryObserver(
      qc,
      challengeMenuQueryOptions({ queryKey: key, queryFn, open: false }),
    );
    observer.subscribe(() => {});
    await settle();
    expect(queryFn).not.toHaveBeenCalled();
  });
});

describe("inboxQueryOptions", () => {
  it("reads on a reopen inside the stale time, so the visit can mark the inbox opened", async () => {
    const qc = client();
    qc.setQueryData(["inbox"], { items: [] });
    const queryFn = vi.fn(async () => ({ items: [] }));
    const observer = new QueryObserver(
      qc,
      inboxQueryOptions({ queryKey: ["inbox"], queryFn, enabled: true }),
    );
    observer.subscribe(() => {});
    await settle();
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult().isFetchedAfterMount).toBe(true);
  });
});
