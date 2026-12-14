import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import type { Persister } from "@tanstack/react-query-persist-client";

const memoryStorageFallback = (): Storage => {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => (map.has(k) ? (map.get(k) ?? null) : null),
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => {
      map.delete(k);
    },
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
};

// Reading `window.localStorage` can throw when the browser blocks storage —
// e.g. iOS Safari with "Block All Cookies" on, certain content blockers, or
// some private-browsing configurations. An uncaught throw here crashes the
// React tree on first render because this runs inside `createAccountCache()`
// from `AccountQueries`'s `useMemo`. Wrap the access, fall back to memory
// storage, and let the rest of the app come up.
function safeLocalStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function createPersister(key: string, active = () => true): Persister {
  const storage = safeLocalStorage() ?? memoryStorageFallback();
  // Check at flush time, after TanStack's throttle.
  return createSyncStoragePersister({
    storage: {
      getItem: (k) => storage.getItem(k),
      removeItem: (k) => storage.removeItem(k),
      setItem: (k, value) => {
        if (active()) storage.setItem(k, value);
      },
    },
    key,
  });
}
