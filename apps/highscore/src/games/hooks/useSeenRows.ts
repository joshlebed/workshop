import { useRef, useState } from "react";
import type { ListViewToken } from "react-native";
import { addSeenRows } from "../lib/friendsScreen";

/**
 * Which rows of a `FlatList` have been on screen, by key, for lazy pictures:
 * pass `onViewableItemsChanged` and `viewabilityConfig` to the list and load a
 * row's image only when `seen.has(key)`. Works the same on web and iOS (both
 * run React Native's viewability tracking). Both props are stable, as
 * `FlatList` requires.
 */
export function useSeenRows() {
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    const keys = viewableItems.filter((v) => v.isViewable && v.key).map((v) => v.key);
    if (keys.length > 0) setSeen((prev) => addSeenRows(prev, keys));
  }).current;
  // Any visible pixel counts: a row half under the header still shows its face.
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 1 }).current;
  return { seen, onViewableItemsChanged, viewabilityConfig };
}
