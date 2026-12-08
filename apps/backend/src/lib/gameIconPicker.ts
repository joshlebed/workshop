import { readImageDimensions } from "./link-preview/image-validation.js";

/**
 * Which of a game site's icons to use. Pure: the fetching is in
 * `lib/gameIcons.ts`.
 *
 * Found by auditing every played game's icon (Dec 2026): the old picker read
 * only `<link>` tags and believed their `sizes` attribute, so it missed the
 * 512px icons sites keep in their web app manifest, rejected good icons that
 * declared no size, and fell back to Google's favicon service, which returns
 * whatever it has (32px for some hosts). So here every candidate is fetched
 * and judged by its real pixels.
 *
 * Deliberately not done: guessing file paths (`/logo512.png` on one site was
 * the default React logo).
 */

export type IconCandidateSource =
  /** `<link rel="apple-touch-icon">`: made to be shown as a tile. */
  | "apple-touch-icon"
  /** An icon in the page's web app manifest. */
  | "manifest"
  /** A manifest icon with `purpose: maskable`: its art sits in a padded safe zone. */
  | "manifest-maskable"
  /** `<link rel="icon">`. */
  | "link-icon"
  /** `games.icon_url`, chosen when the game was added. */
  | "stored"
  /** `og:image` / `twitter:image`: the page's share picture, used only when square. */
  | "share-image"
  /** Google's favicon service for the host: always answers, often small. */
  | "google";

export interface IconCandidate {
  url: string;
  source: IconCandidateSource;
}

function attr(attrs: string, name: string): string | null {
  const match = attrs.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"),
  );
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value === undefined ? null : value.replace(/&amp;/g, "&").trim();
}

function absolute(href: string, base: URL): string | null {
  try {
    const url = new URL(href, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** The icons a page advertises, and its manifest's URL if it names one. */
export function pageIconCandidates(
  html: string,
  base: URL,
): { candidates: IconCandidate[]; manifestUrl: string | null } {
  const candidates: IconCandidate[] = [];
  let manifestUrl: string | null = null;
  const add = (href: string | null, source: IconCandidateSource) => {
    const url = href ? absolute(href, base) : null;
    if (url) candidates.push({ url, source });
  };

  for (const match of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = match[1] ?? "";
    const rel = (attr(attrs, "rel") ?? "").toLowerCase();
    const href = attr(attrs, "href");
    if (rel.includes("apple-touch-icon")) add(href, "apple-touch-icon");
    else if (rel === "icon" || rel === "shortcut icon") add(href, "link-icon");
    else if (rel === "manifest" && href) manifestUrl ??= absolute(href, base);
  }
  for (const match of html.matchAll(/<meta\b([^>]*)>/gi)) {
    const attrs = match[1] ?? "";
    const name = (attr(attrs, "property") ?? attr(attrs, "name") ?? "").toLowerCase();
    if (name === "og:image" || name === "twitter:image") add(attr(attrs, "content"), "share-image");
  }
  return { candidates, manifestUrl };
}

/** The icons a web app manifest lists; empty for anything that is not one. */
export function manifestIconCandidates(json: string, manifestUrl: URL): IconCandidate[] {
  let manifest: unknown;
  try {
    manifest = JSON.parse(json);
  } catch {
    return [];
  }
  const icons = (manifest as { icons?: unknown } | null)?.icons;
  if (!Array.isArray(icons)) return [];
  const out: IconCandidate[] = [];
  for (const icon of icons) {
    const { src, purpose } = (icon ?? {}) as { src?: unknown; purpose?: unknown };
    const url = typeof src === "string" ? absolute(src, manifestUrl) : null;
    if (!url) continue;
    // "any maskable" is drawn for both uses, so it counts as a plain icon.
    const maskableOnly = typeof purpose === "string" && purpose.trim().toLowerCase() === "maskable";
    out.push({ url, source: maskableOnly ? "manifest-maskable" : "manifest" });
  }
  return out;
}

export interface MeasuredIcon {
  kind: "png" | "jpeg" | "svg";
  body: Buffer;
  /** Shorter side in pixels; `Infinity` for an SVG. */
  size: number;
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function isPng(bytes: Uint8Array, offset = 0): boolean {
  return (
    bytes.length > offset + PNG_MAGIC.length && PNG_MAGIC.every((b, i) => bytes[offset + i] === b)
  );
}

/** The largest PNG stored inside an `.ico`; null when it holds only bitmaps. */
function largestPngInIco(bytes: Buffer): Buffer | null {
  const count = bytes.readUInt16LE(4);
  let best: Buffer | null = null;
  for (let i = 0; i < count && 6 + (i + 1) * 16 <= bytes.length; i++) {
    const entry = 6 + i * 16;
    const length = bytes.readUInt32LE(entry + 8);
    const offset = bytes.readUInt32LE(entry + 12);
    if (offset + length > bytes.length || !isPng(bytes, offset)) continue;
    if (!best || length > best.length) best = bytes.subarray(offset, offset + length);
  }
  return best;
}

function looksLikeSvg(bytes: Buffer): boolean {
  const head = bytes.subarray(0, 2048).toString("utf8").trimStart().toLowerCase();
  return head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"));
}

/**
 * What a fetched candidate is, by its bytes (never its label or extension).
 * Null for anything we cannot use: not a picture, a format the renderer does
 * not read (WebP, GIF, bitmap-only `.ico`), or a picture that is not square
 * (a 1200x630 share card is not an icon).
 */
export function measureIcon(bytes: Buffer): MeasuredIcon | null {
  if (bytes.length < 16) return null;
  if (looksLikeSvg(bytes)) return { kind: "svg", body: bytes, size: Number.POSITIVE_INFINITY };
  const isIco = bytes.readUInt32LE(0) === 0x00010000;
  const body = isIco ? largestPngInIco(bytes) : bytes;
  if (!body) return null;
  const kind = isPng(body)
    ? "png"
    : body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff
      ? "jpeg"
      : null;
  if (!kind) return null;
  const dims = readImageDimensions(body);
  if (!dims || dims.width < 1 || dims.height < 1) return null;
  const ratio = dims.width / dims.height;
  if (ratio < 0.9 || ratio > 1.1) return null;
  return { kind, body, size: Math.min(dims.width, dims.height) };
}

/** Sharp at the largest size we draw an icon (380px on the preview card). */
const GOOD_SIZE = 180;
/** Past this, more pixels are not better: everything is stored at 512 at most. */
const SIZE_CAP = 512;

const SOURCE_ORDER: IconCandidateSource[] = [
  "apple-touch-icon",
  "manifest",
  "link-icon",
  "stored",
  "manifest-maskable",
  "share-image",
  "google",
];

/**
 * Lower is better.
 * 0: the site's own icon, 180px or more. 1: the site's own SVG (rasterized).
 * 2: a 180px+ picture that is not quite an icon (maskable: padded; share
 * image: may be a screenshot). 3: whatever is left, where only size counts.
 */
function tier(source: IconCandidateSource, icon: MeasuredIcon): number {
  const own = source !== "google" && source !== "share-image" && source !== "manifest-maskable";
  if (icon.kind === "svg") return source === "share-image" ? 3 : 1;
  if (icon.size < GOOD_SIZE) return 3;
  return own ? 0 : source === "google" ? 3 : 2;
}

/**
 * A touch icon is drawn to be shown as a tile (opaque, padded), so a sharp
 * one beats a bigger manifest or favicon file: on two of the most played
 * games those were sparse art on a see-through background.
 */
function madeAsTile(source: IconCandidateSource, icon: MeasuredIcon): boolean {
  return source === "apple-touch-icon" && icon.kind !== "svg" && icon.size >= GOOD_SIZE;
}

/** Candidates best first. An SVG among the leftovers counts as small: it is tried last. */
export function rankIcons<T extends { source: IconCandidateSource; icon: MeasuredIcon }>(
  measured: T[],
): T[] {
  const size = (c: T) => (c.icon.kind === "svg" ? 0 : Math.min(c.icon.size, SIZE_CAP));
  return [...measured].sort(
    (a, b) =>
      tier(a.source, a.icon) - tier(b.source, b.icon) ||
      Number(madeAsTile(b.source, b.icon)) - Number(madeAsTile(a.source, a.icon)) ||
      size(b) - size(a) ||
      SOURCE_ORDER.indexOf(a.source) - SOURCE_ORDER.indexOf(b.source),
  );
}
