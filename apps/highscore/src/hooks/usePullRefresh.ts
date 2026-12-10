import { useState } from "react";

// State for a `PullToRefresh`: the spinner shows for a pull the user made, and
// only for that. Never bind `refreshing` to a query's `isRefetching` /
// `isFetching`: those are also true for every background read (a board opening
// refetches the home's games list, a mutation invalidates it, the web poll),
// and on iOS a `RefreshControl` told to refresh while its screen is covered
// comes back with the spinner frozen in place.
export function usePullRefresh(refetch: () => Promise<unknown>): {
  refreshing: boolean;
  onRefresh: () => void;
} {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = () => {
    setRefreshing(true);
    void refetch().finally(() => setRefreshing(false));
  };
  return { refreshing, onRefresh };
}
