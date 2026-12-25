import { API_URL } from "@workshop/api-client/config";
import { deviceCacheGet, deviceCacheSet } from "../../lib/deviceCache";
import { storeImageOnPhone } from "../../lib/storedImage";

const STORE_KEY = "game-icon-days";
/** The backend looks for a newer icon this often too. */
const REFRESH_AFTER_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// Game id -> the day (since 1970) its icon on this phone was downloaded.
let days: Record<string, number> | null = null;
const refreshing = new Set<string>();

function readDays(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(deviceCacheGet(STORE_KEY) ?? "{}");
    if (typeof value !== "object" || value === null) return {};
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, number] =>
        Number.isInteger(entry[1]),
      ),
    );
  } catch {
    return {};
  }
}

function remember(gameId: string, day: number): void {
  days = { ...days, [gameId]: day };
  deviceCacheSet(STORE_KEY, JSON.stringify(days));
}

function iconUrl(gameId: string, day: number): string {
  return `${API_URL}/v1/game-icons/${encodeURIComponent(gameId)}?d=${day}`;
}

/**
 * Where a game's icon is loaded from: the backend's own copy
 * (`GET /v1/game-icons/:gameId`), never `Game.iconUrl`. The copy is the best
 * icon the game's site has, always a PNG or JPEG (an SVG is rasterized
 * server-side), and does not depend on the game's site being up.
 *
 * The phone keeps a picture for as long as its address stays the same, so the
 * address names the day it was downloaded (the server ignores `d`). After a
 * week the old icon is still returned, at once, while a new copy downloads;
 * the next time the icon is drawn it is the new one.
 */
export function storedGameIconUrl(gameId: string, now = Date.now()): string {
  days ??= readDays();
  const today = Math.floor(now / DAY_MS);
  const day = days[gameId];
  if (day === undefined || day > today) {
    remember(gameId, today);
    return iconUrl(gameId, today);
  }
  if (today - day >= REFRESH_AFTER_DAYS && !refreshing.has(gameId)) {
    refreshing.add(gameId);
    storeImageOnPhone(iconUrl(gameId, today))
      .then((stored) => {
        if (stored) remember(gameId, today);
      })
      .catch(() => {
        // Offline: keep the old one and ask again next time.
      })
      .finally(() => refreshing.delete(gameId));
  }
  return iconUrl(gameId, day);
}
