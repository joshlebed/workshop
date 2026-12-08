import { eq } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { withDbRetry } from "../db/retry.js";
import { games } from "../db/schema.js";
import { getImageObject, imageStorageAvailable, putImageObject } from "./imageStorage.js";
import type { Image } from "./images.js";
import { googleFaviconUrl } from "./link-preview/image-validation.js";
import { logger } from "./logger.js";
import { assertHostnameSafe, parseAndValidateUrl } from "./ssrf-guard.js";

/**
 * Our own copy of each game's icon, for surfaces that must not wait on (or
 * fail with) the game's site: the challenge link preview card draws it.
 *
 * `games.icon_url` points at a third party (the game's own site, or Google's
 * favicon service). `readGameIcon` keeps a copy in image storage under
 * `game-icons/<game id>.json` and goes to the third party only when there is
 * no copy or the copy is over a week old. A fresh copy is served without a
 * database query.
 *
 * - Only PNG and JPEG are kept (checked by their first bytes, never the
 *   label): they are what every renderer draws. Anything else (SVG, ICO, an
 *   HTML error page) falls through to Google's favicon for the game's host,
 *   which is always a PNG.
 * - A refresh that fails keeps serving the old copy and tries again in an
 *   hour; with no old copy, "no icon" is remembered for that hour, so a dead
 *   site costs one timeout an hour, not one per request.
 * - The icon URL can come from a page a user linked, so every hop goes
 *   through the SSRF guard.
 */

export const GAME_ICON_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const GAME_ICON_RETRY_MS = 60 * 60 * 1000;
const MAX_ICON_BYTES = 512 * 1024;
const FETCH_TIMEOUT_MS = 2500;
const MAX_REDIRECTS = 3;

type IconContentType = "image/png" | "image/jpeg";

interface StoredIcon {
  /** When the third party was last asked. */
  checkedAt: string;
  /** Whether that last ask produced a picture. */
  ok: boolean;
  contentType: IconContentType | null;
  /** Base64 of the newest picture we got; null = never got one. */
  body: string | null;
}

export interface GameIconDeps {
  /** The bytes at a URL, or null when they could not be had. */
  fetchBytes?: (url: string) => Promise<Buffer | null>;
  now?: () => number;
}

function storageKey(gameId: string): string {
  return `game-icons/${gameId}.json`;
}

/** PNG or JPEG by magic bytes; null for anything else. */
export function rasterIconType(bytes: Uint8Array): IconContentType | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length > png.length && png.every((b, i) => bytes[i] === b)) return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

function parseStored(body: Buffer): StoredIcon | null {
  try {
    const value: unknown = JSON.parse(body.toString("utf8"));
    if (typeof value !== "object" || value === null) return null;
    const { checkedAt, ok, contentType, body: picture } = value as Record<string, unknown>;
    if (typeof checkedAt !== "string" || typeof ok !== "boolean") return null;
    if (picture === null) return { checkedAt, ok, contentType: null, body: null };
    if (typeof picture !== "string") return null;
    if (contentType !== "image/png" && contentType !== "image/jpeg") return null;
    return { checkedAt, ok, contentType, body: picture };
  } catch {
    return null;
  }
}

async function readStored(gameId: string): Promise<StoredIcon | null> {
  try {
    const body = await getImageObject(storageKey(gameId));
    return body ? parseStored(body) : null;
  } catch (error) {
    logger.warn("game icon cache unreadable", { gameId, error });
    return null;
  }
}

async function writeStored(gameId: string, stored: StoredIcon): Promise<void> {
  if (!imageStorageAvailable()) return;
  try {
    await putImageObject(
      storageKey(gameId),
      Buffer.from(JSON.stringify(stored)),
      "application/json",
    );
  } catch (error) {
    logger.warn("game icon cache write failed", { gameId, error });
  }
}

function imageOf(stored: StoredIcon | null): Image | null {
  if (!stored?.body || !stored.contentType) return null;
  return { contentType: stored.contentType, body: Buffer.from(stored.body, "base64") };
}

/**
 * GETs `url`, re-checking the host on every redirect hop, and returns at most
 * `MAX_ICON_BYTES`. Null on any failure: a block, a non-2xx, a timeout, a
 * body over the cap.
 */
async function fetchIconBytes(url: string): Promise<Buffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let current = parseAndValidateUrl(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await assertHostnameSafe(current.hostname);
      const res = await fetch(current.toString(), {
        redirect: "manual",
        headers: { Accept: "image/png,image/jpeg,image/*;q=0.8" },
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) return null;
        current = parseAndValidateUrl(new URL(location, current).toString());
        continue;
      }
      if (!res.ok || !res.body) return null;
      const chunks: Uint8Array[] = [];
      let total = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_ICON_BYTES) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
      return Buffer.concat(chunks);
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Where to ask for a game's icon, best first. */
function iconSources(game: { url: string; iconUrl: string | null }): string[] {
  const sources = game.iconUrl ? [game.iconUrl] : [];
  try {
    sources.push(googleFaviconUrl(new URL(game.url).hostname));
  } catch {
    // A game URL that does not parse has no host to ask Google about.
  }
  return [...new Set(sources)];
}

/**
 * A game's icon from our copy, refreshed from its source when the copy is
 * missing or over a week old. Null = no such game, or no drawable icon.
 */
export async function readGameIcon(gameId: string, deps: GameIconDeps = {}): Promise<Image | null> {
  const now = (deps.now ?? Date.now)();
  const fetchBytes = deps.fetchBytes ?? fetchIconBytes;

  const stored = await readStored(gameId);
  if (stored) {
    const age = now - Date.parse(stored.checkedAt);
    if (age >= 0 && age < (stored.ok ? GAME_ICON_TTL_MS : GAME_ICON_RETRY_MS)) {
      return imageOf(stored);
    }
  }

  const [game] = await withDbRetry(() =>
    getDb()
      .select({ url: games.url, iconUrl: games.iconUrl })
      .from(games)
      .where(eq(games.id, gameId))
      .limit(1),
  );
  if (!game) return null;

  const checkedAt = new Date(now).toISOString();
  for (const source of iconSources(game)) {
    const bytes = await fetchBytes(source);
    const contentType = bytes ? rasterIconType(bytes) : null;
    if (!bytes || !contentType) continue;
    await writeStored(gameId, { checkedAt, ok: true, contentType, body: bytes.toString("base64") });
    return { contentType, body: bytes };
  }

  logger.warn("game icon refresh failed", { gameId, hadCopy: !!stored?.body });
  // Keep the old picture (if any) and ask again in an hour.
  await writeStored(gameId, {
    checkedAt,
    ok: false,
    contentType: stored?.contentType ?? null,
    body: stored?.body ?? null,
  });
  return imageOf(stored);
}
