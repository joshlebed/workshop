import { API_URL } from "@workshop/api-client/config";
import { type ReactNode, useState } from "react";
import { Image, type ImageStyle, type StyleProp } from "react-native";

/**
 * Where a game's icon is loaded from: the backend's own copy
 * (`GET /v1/game-icons/:gameId`), never `Game.iconUrl`. The copy is the best
 * icon the game's site has, always a PNG or JPEG (an SVG is rasterized
 * server-side), and does not depend on the game's site being up.
 */
export function gameIconUrl(gameId: string): string {
  return `${API_URL}/v1/game-icons/${encodeURIComponent(gameId)}`;
}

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
  if (!gameId || failedId === gameId) return fallback;
  return (
    <Image
      source={{ uri: gameIconUrl(gameId) }}
      style={style}
      onError={() => setFailedId(gameId)}
      accessibilityIgnoresInvertColors
    />
  );
}
