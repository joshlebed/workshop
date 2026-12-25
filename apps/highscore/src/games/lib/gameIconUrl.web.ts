import { API_URL } from "@workshop/api-client/config";

/** One address for good: the browser re-checks it as the server's `Cache-Control` says. */
export function storedGameIconUrl(gameId: string): string {
  return `${API_URL}/v1/game-icons/${encodeURIComponent(gameId)}`;
}
