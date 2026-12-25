import { type ReactNode, useMemo, useState } from "react";
import type { ImageStyle, StyleProp } from "react-native";
import { StoredImage } from "../../lib/storedImage";
import { storedGameIconUrl } from "../lib/gameIconUrl";

/**
 * A game's icon, or `fallback` when there is no game or the icon did not load
 * (the backend has none for a few games).
 */
export function GameIcon({
  gameId,
  style,
  fallback,
}: {
  gameId: string | null | undefined;
  style: StyleProp<ImageStyle>;
  fallback: ReactNode;
}) {
  // Remember which game failed, not just "failed": list rows are recycled.
  const [failedId, setFailedId] = useState<string | null>(null);
  // Settled once per icon, so a fresh copy never swaps in while it is on screen.
  const uri = useMemo(() => (gameId ? storedGameIconUrl(gameId) : null), [gameId]);
  if (!gameId || !uri || failedId === gameId) return fallback;
  return (
    <StoredImage
      uri={uri}
      style={style}
      onError={() => setFailedId(gameId)}
      accessibilityIgnoresInvertColors
    />
  );
}
