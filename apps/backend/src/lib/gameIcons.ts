import { eq } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { withDbRetry } from "../db/retry.js";
import { games } from "../db/schema.js";
import {
  type IconCandidate,
  manifestIconCandidates,
  measureIcon,
  pageIconCandidates,
  rankIcons,
} from "./gameIconPicker.js";
import { prepareIcon } from "./iconRaster.js";
import { getImageObject, imageStorageAvailable, putImageObject } from "./imageStorage.js";
import type { Image } from "./images.js";
import { googleFaviconUrl } from "./link-preview/image-validation.js";
import { logger } from "./logger.js";
import { shrinkPicture } from "./smallPicture.js";
import { assertHostnameSafe, parseAndValidateUrl } from "./ssrf-guard.js";

/**
 * Our own copy of each game's icon. Every surface draws this copy, never the
 * game's site: the HighScore app (`GameIcon`) and the challenge link preview
 * card, through the public `GET /v1/game-icons/:gameId`.
 *
 * `readGameIcon` keeps the copy in image storage under
 * `game-icons/<game id>.json` and goes out to the internet only when there is
 * no copy, the copy is over a week old, or it was chosen by an older picker
 * (`PICKER_VERSION`). A fresh copy is served without a database query.
 *
 * - **Choosing** (`pickIcon`): the game's page is read for the icons it
 *   advertises (`<link>` tags, its web app manifest, a square share image),
 *   `games.icon_url` and Google's favicon for the host are added, every
 *   candidate is fetched and measured by its real pixels, and
 *   `lib/gameIconPicker.ts` ranks them.
 * - **Storing**: always a PNG or JPEG of at most 512px. `lib/iconRaster.ts`
 *   rasterizes an SVG, scales down an oversized picture and puts dark art
 *   with a see-through background on a light tile. The app gets a smaller
 *   copy kept in the same file (`readSmallGameIcon`).
 * - A refresh that finds nothing keeps serving the old copy and tries again in
 *   an hour; with no old copy, "no icon" is remembered for that hour, so a
 *   dead site costs one round of timeouts an hour, not one per request.
 * - Page and icon URLs can come from a page a user linked, so every hop of
 *   every fetch goes through the SSRF guard.
 */

export const GAME_ICON_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const GAME_ICON_RETRY_MS = 60 * 60 * 1000;
/**
 * Raise when the picker or the stored picture's form changes, so copies an
 * older version chose are replaced on their next read instead of in a week.
 */
const PICKER_VERSION = 2;
/** The largest icon the app draws: 52 points on a 3x screen, rounded up. */
const SMALL_EDGE = 160;
const MAX_ICON_BYTES = 1024 * 1024;
const MAX_PAGE_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 2500;
const PAGE_TIMEOUT_MS = 3000;
const MAX_REDIRECTS = 3;
/** Candidates fetched per refresh; a page listing forty sizes gets the first of each kind. */
const MAX_CANDIDATES = 12;
// Sites serve their full `<head>` to a browser; several answer a bot with a
// challenge page or a 403.
const USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

type IconContentType = "image/png" | "image/jpeg";

interface StoredIcon {
  /** `PICKER_VERSION` that wrote this copy; absent on the first version's. */
  v?: number;
  /** When the internet was last asked. */
  checkedAt: string;
  /** Whether that last ask produced a picture. */
  ok: boolean;
  contentType: IconContentType | null;
  /** Base64 of the newest picture we got; null = never got one. */
  body: string | null;
  /** `body` at the size the app draws it; absent until it is first asked for. */
  small?: { contentType: IconContentType; body: string } | null;
  /** Where the picture came from, for whoever debugs a bad icon. */
  from?: { source: string; url: string } | null;
}

interface FetchOptions {
  accept: string;
  maxBytes: number;
  timeoutMs: number;
}

export interface GameIconDeps {
  /** The bytes at a URL, or null when they could not be had. */
  fetchBytes?: (url: string, options: FetchOptions) => Promise<Buffer | null>;
  now?: () => number;
}

function storageKey(gameId: string): string {
  return `game-icons/${gameId}.json`;
}

function isIconContentType(value: unknown): value is IconContentType {
  return value === "image/png" || value === "image/jpeg";
}

function parseStored(body: Buffer): StoredIcon | null {
  try {
    const value: unknown = JSON.parse(body.toString("utf8"));
    if (typeof value !== "object" || value === null) return null;
    const {
      v,
      checkedAt,
      ok,
      contentType,
      body: picture,
      small,
      from,
    } = value as Record<string, unknown>;
    if (typeof checkedAt !== "string" || typeof ok !== "boolean") return null;
    const version = typeof v === "number" ? v : 1;
    if (picture === null) return { v: version, checkedAt, ok, contentType: null, body: null };
    if (typeof picture !== "string") return null;
    if (!isIconContentType(contentType)) return null;
    const copy = (small ?? {}) as { contentType?: unknown; body?: unknown };
    const { source, url } = (from ?? {}) as { source?: unknown; url?: unknown };
    return {
      v: version,
      checkedAt,
      ok,
      contentType,
      body: picture,
      small:
        isIconContentType(copy.contentType) && typeof copy.body === "string"
          ? { contentType: copy.contentType, body: copy.body }
          : null,
      from: typeof source === "string" && typeof url === "string" ? { source, url } : null,
    };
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

function imageOf(stored: Pick<StoredIcon, "contentType" | "body"> | null): Image | null {
  if (!stored?.body || !stored.contentType) return null;
  return { contentType: stored.contentType, body: Buffer.from(stored.body, "base64") };
}

/**
 * GETs `url`, re-checking the host on every redirect hop, and returns at most
 * `maxBytes`. Null on any failure: a block, a non-2xx, a timeout, a body over
 * the cap.
 */
async function fetchGuarded(url: string, options: FetchOptions): Promise<Buffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    let current = parseAndValidateUrl(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await assertHostnameSafe(current.hostname);
      const res = await fetch(current.toString(), {
        redirect: "manual",
        headers: { Accept: options.accept, "User-Agent": USER_AGENT },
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
        if (total > options.maxBytes) {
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

const IMAGE_FETCH: FetchOptions = {
  accept: "image/png,image/jpeg,image/svg+xml,image/*;q=0.8",
  maxBytes: MAX_ICON_BYTES,
  timeoutMs: FETCH_TIMEOUT_MS,
};

/** Every icon worth fetching for a game: what its page advertises, what we stored, Google's. */
async function gatherCandidates(
  game: { url: string; iconUrl: string | null },
  fetchBytes: NonNullable<GameIconDeps["fetchBytes"]>,
): Promise<IconCandidate[]> {
  const candidates: IconCandidate[] = [];
  let pageUrl: URL | null = null;
  try {
    pageUrl = new URL(game.url);
  } catch {
    // A game URL that does not parse has no page to read and no host to ask about.
  }

  if (pageUrl) {
    const html = await fetchBytes(pageUrl.href, {
      accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      maxBytes: MAX_PAGE_BYTES,
      timeoutMs: PAGE_TIMEOUT_MS,
    });
    if (html) {
      const page = pageIconCandidates(html.toString("utf8"), pageUrl);
      candidates.push(...page.candidates);
      if (page.manifestUrl) {
        const manifest = await fetchBytes(page.manifestUrl, {
          accept: "application/manifest+json,application/json,*/*;q=0.8",
          maxBytes: MAX_MANIFEST_BYTES,
          timeoutMs: FETCH_TIMEOUT_MS,
        });
        if (manifest) {
          candidates.push(
            ...manifestIconCandidates(manifest.toString("utf8"), new URL(page.manifestUrl)),
          );
        }
      }
    }
  }
  if (game.iconUrl) {
    const fromGoogle = game.iconUrl.startsWith("https://www.google.com/s2/favicons");
    if (!fromGoogle) candidates.push({ url: game.iconUrl, source: "stored" });
  }
  if (pageUrl) {
    candidates.push({ url: googleFaviconUrl(pageUrl.hostname, 256), source: "google" });
  }

  // One fetch per URL, and never so many that a page listing every size it
  // has costs us dozens of requests: the last entries of a kind are dropped
  // first, and Google's (the one that always answers) is always kept.
  const seen = new Set<string>();
  const unique = candidates.filter((c) => !seen.has(c.url) && seen.add(c.url));
  const google = unique.filter((c) => c.source === "google");
  return [...unique.filter((c) => c.source !== "google").slice(0, MAX_CANDIDATES - 1), ...google];
}

interface PickedIcon {
  contentType: IconContentType;
  body: Buffer;
  from: { source: string; url: string };
}

/** The best icon the internet has for a game right now, ready to store; null = none. */
async function pickIcon(
  game: { url: string; iconUrl: string | null },
  fetchBytes: NonNullable<GameIconDeps["fetchBytes"]>,
): Promise<PickedIcon | null> {
  const candidates = await gatherCandidates(game, fetchBytes);
  const fetched = await Promise.all(
    candidates.map(async (candidate) => {
      const bytes = await fetchBytes(candidate.url, IMAGE_FETCH);
      const icon = bytes ? measureIcon(bytes) : null;
      return icon ? { ...candidate, icon } : null;
    }),
  );
  // Best first; one that turns out to draw nothing (an SVG of text with no
  // font) gives way to the next.
  for (const choice of rankIcons(fetched.filter((c) => c !== null))) {
    const prepared = await prepareIcon(choice.icon);
    if (!prepared) continue;
    return {
      contentType: prepared.contentType,
      body: prepared.body,
      from: { source: choice.source, url: choice.url },
    };
  }
  return null;
}

/**
 * A game's icon from our copy, refreshed from the internet when the copy is
 * missing, over a week old, or from an older picker. Null = no such game, or
 * no drawable icon.
 */
async function currentIcon(gameId: string, deps: GameIconDeps): Promise<StoredIcon | null> {
  const now = (deps.now ?? Date.now)();
  const fetchBytes = deps.fetchBytes ?? fetchGuarded;

  const stored = await readStored(gameId);
  if (stored && stored.v === PICKER_VERSION) {
    const age = now - Date.parse(stored.checkedAt);
    if (age >= 0 && age < (stored.ok ? GAME_ICON_TTL_MS : GAME_ICON_RETRY_MS)) {
      return stored;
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
  const picked = await pickIcon(game, fetchBytes);
  if (picked) {
    const fresh: StoredIcon = {
      v: PICKER_VERSION,
      checkedAt,
      ok: true,
      contentType: picked.contentType,
      body: picked.body.toString("base64"),
      from: picked.from,
    };
    await writeStored(gameId, fresh);
    logger.info("game icon refreshed", { gameId, ...picked.from, bytes: picked.body.byteLength });
    return fresh;
  }

  logger.warn("game icon refresh failed", { gameId, hadCopy: !!stored?.body });
  // Keep the old picture (if any) and ask again in an hour.
  const kept: StoredIcon = {
    v: PICKER_VERSION,
    checkedAt,
    ok: false,
    contentType: stored?.contentType ?? null,
    body: stored?.body ?? null,
    small: stored?.small ?? null,
    from: stored?.from ?? null,
  };
  await writeStored(gameId, kept);
  return kept;
}

/** The stored picture, at most 512px: what the challenge card draws from. */
export async function readGameIcon(gameId: string, deps: GameIconDeps = {}): Promise<Image | null> {
  return imageOf(await currentIcon(gameId, deps));
}

/** The same icon at the size the app draws it, made and stored on first use. */
export async function readSmallGameIcon(
  gameId: string,
  deps: GameIconDeps = {},
): Promise<Image | null> {
  const stored = await currentIcon(gameId, deps);
  const full = imageOf(stored);
  if (!stored || !full) return null;
  if (stored.small) return imageOf(stored.small);
  const small = await shrinkPicture(full.body, SMALL_EDGE);
  if (!small) return full;
  await writeStored(gameId, {
    ...stored,
    small: { contentType: small.contentType, body: small.body.toString("base64") },
  });
  return small;
}
