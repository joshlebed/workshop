import { QueryClient } from "@tanstack/react-query";
import type { Persister, PersistQueryClientOptions } from "@tanstack/react-query-persist-client";
import { SHARED_TYPES_VERSION } from "@workshop/shared/constants";
import { createPersister } from "./persister";

// The v1 payload has no subject, so it can never be safely migrated.
export async function removeLegacyCache() {
  await createPersister("workshop.query-cache.v1").removeClient();
}

export const PERSIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function getPersistBusterKey(typesVersion: string = SHARED_TYPES_VERSION): string {
  return `workshop:${typesVersion}`;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
        staleTime: 30_000,
        gcTime: PERSIST_MAX_AGE_MS,
        retry: (failureCount, error) => {
          if (error && typeof error === "object" && "status" in error) {
            const status = (error as { status: number }).status;
            if (status === 401 || status === 403 || status === 404) return false;
          }
          return failureCount < 2;
        },
      },
      mutations: {
        retry: false,
      },
    },
  });
}

function getPersistOptions(persister: Persister): Omit<PersistQueryClientOptions, "queryClient"> {
  return {
    persister,
    maxAge: PERSIST_MAX_AGE_MS,
    buster: getPersistBusterKey(),
    dehydrateOptions: {
      // Don't persist mutations — they're transient. Failed mutations should
      // surface a "Retry?" toast in-session, not survive a cold start.
      shouldDehydrateMutation: () => false,
      // Don't persist failed queries; rehydrating an error-shaped cache entry
      // would race the live refetch and confuse the UI.
      shouldDehydrateQuery: (query) => query.state.status === "success",
    },
  };
}

/**
 * Run once the persisted cache has been restored. A restored entry keeps its
 * original `dataUpdatedAt`, so for up to `staleTime` after it was saved a
 * reload counted it fresh and fetched nothing: a list renamed elsewhere, or a
 * view just saved, kept its old state across the reload. Marking everything
 * stale keeps the cached content on screen (content before chrome) and
 * refetches what is mounted.
 */
export function refreshRestoredCache(client: QueryClient): Promise<void> {
  return client.invalidateQueries();
}

// Never share a client across identities. In-flight promises and mutation callbacks
// can outlive a screen. Even a late setQueryData then only touches a retired client.
export function createAccountCache(userId: string | null) {
  const client = createQueryClient();
  let retired = false;
  const persister = userId
    ? createPersister(`workshop.query-cache.v2.${userId}`, () => !retired)
    : null;
  return {
    client,
    persistOptions: persister && getPersistOptions(persister),
    async retire() {
      retired = true;
      client.clear();
      await persister?.removeClient();
    },
  };
}
