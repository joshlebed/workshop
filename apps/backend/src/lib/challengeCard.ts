import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rasterizeSvg } from "./iconRaster.js";
import type { Image } from "./images.js";
import { logger } from "./logger.js";

/**
 * The challenge link's preview picture (`/og/c/:token.png` on highscore.live):
 * the challenger's photo beside the game's icon, no words.
 *
 * Drawn here, in the Lambda, and not by the HighScore Pages function: a
 * Cloudflare Worker on the free plan gets 10ms of CPU per request and this
 * card costs ~1s there (decoding a phone photo and a 1200×630 background,
 * then PNG-encoding the result), so most renders were killed. A render killed
 * after the 200 was sent left an empty body that the edge kept for a day: the
 * "thumbnail isn't working" bug of Dec 2026. The Pages function now only
 * proxies these bytes.
 *
 * The layout is the one the Pages function drew with Satori
 * (`renderChallengePictureHtml` in apps/highscore/functions/_lib/og.ts, kept
 * there for its text fallback card), as plain SVG for resvg.
 *
 * The background, the brand icon and the font are HighScore's own files
 * (`apps/highscore/public/`): read from there when running from source, and
 * copied beside the handler by scripts/bundle.mjs.
 */

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

const PICTURE_SIZE = 380;
const PICTURE_RING = 8;
const PICTURE_OVERLAP = 56;
const RING_COLOR = "#0F0D14";
const CORNER_ICON = 96;
const CORNER_RIGHT = 56;
const CORNER_BOTTOM = 48;
const BRAND_TILE_ICON = 280;
const INITIAL_FONT_SIZE = 190;
/** Inter's cap height, as a share of the font size: centres a capital. */
const INTER_CAP_HEIGHT = 0.727;

export interface CardPicture {
  contentType: string;
  body: Buffer;
}

export interface ChallengeCardInput {
  /** The challenger's photo; null = their initial in a circle. */
  avatar: CardPicture | null;
  /** One character, already upper-cased; "?" when there is no name. */
  initial: string;
  /** The game's icon; null = the HighScore icon on a tile, and no corner mark. */
  gameIcon: CardPicture | null;
}

export interface ChallengeCardAssets {
  /** The 1200×630 background, as a `data:` URL. */
  background: string;
  /** The HighScore icon artwork, as a `data:` URL. */
  brandIcon: string;
}

/** The only formats the card draws (what resvg decodes reliably). */
export function drawablePicture(image: Image | null): CardPicture | null {
  if (!image || image.body.byteLength === 0) return null;
  return image.contentType === "image/png" || image.contentType === "image/jpeg" ? image : null;
}

/** The letter drawn when there is no photo: the name's first character, or "?". */
export function cardInitial(displayName: string | null): string {
  const first = Array.from(displayName?.trim() ?? "")[0];
  return first ? first.toUpperCase() : "?";
}

function dataUrl(picture: CardPicture): string {
  return `data:${picture.contentType};base64,${picture.body.toString("base64")}`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** The card as an SVG document. Pure: everything it draws comes in as arguments. */
export function buildChallengeCardSvg(
  input: ChallengeCardInput,
  assets: ChallengeCardAssets,
): string {
  const outer = PICTURE_SIZE + PICTURE_RING * 2;
  const rowWidth = outer * 2 - PICTURE_OVERLAP;
  const left = (CARD_WIDTH - rowWidth) / 2;
  const top = (CARD_HEIGHT - outer) / 2;

  // The person: a ring in the card's colour, then the photo (or initial) inside.
  const personCx = left + outer / 2;
  const cy = top + outer / 2;
  const radius = PICTURE_SIZE / 2;
  const personX = personCx - radius;
  const pictureY = cy - radius;
  const person = input.avatar
    ? `<image x="${personX}" y="${pictureY}" width="${PICTURE_SIZE}" height="${PICTURE_SIZE}" preserveAspectRatio="xMidYMid slice" clip-path="url(#person)" xlink:href="${dataUrl(input.avatar)}"/>`
    : `<circle cx="${personCx}" cy="${cy}" r="${radius}" fill="#3B2F5C"/><text x="${personCx}" y="${cy + (INITIAL_FONT_SIZE * INTER_CAP_HEIGHT) / 2}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="${INITIAL_FONT_SIZE}" fill="#F5F2EE">${escapeXml(input.initial)}</text>`;

  // The game: a rounded square overlapping the person by PICTURE_OVERLAP.
  const gameOuterX = left + outer - PICTURE_OVERLAP;
  const gameX = gameOuterX + PICTURE_RING;
  const outerRadius = outer * 0.23;
  const innerRadius = PICTURE_SIZE * 0.22;
  const brandInset = (PICTURE_SIZE - BRAND_TILE_ICON) / 2;
  const game = input.gameIcon
    ? `<image x="${gameX}" y="${pictureY}" width="${PICTURE_SIZE}" height="${PICTURE_SIZE}" preserveAspectRatio="xMidYMid slice" clip-path="url(#game)" xlink:href="${dataUrl(input.gameIcon)}"/>`
    : `<rect x="${gameX}" y="${pictureY}" width="${PICTURE_SIZE}" height="${PICTURE_SIZE}" rx="${innerRadius}" fill="#1F1A2B"/><image x="${gameX + brandInset}" y="${pictureY + brandInset}" width="${BRAND_TILE_ICON}" height="${BRAND_TILE_ICON}" preserveAspectRatio="xMidYMid meet" xlink:href="${assets.brandIcon}"/>`;
  const corner = input.gameIcon
    ? `<image x="${CARD_WIDTH - CORNER_RIGHT - CORNER_ICON}" y="${CARD_HEIGHT - CORNER_BOTTOM - CORNER_ICON}" width="${CORNER_ICON}" height="${CORNER_ICON}" preserveAspectRatio="xMidYMid meet" xlink:href="${assets.brandIcon}"/>`
    : "";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">`,
    `<defs><clipPath id="person"><circle cx="${personCx}" cy="${cy}" r="${radius}"/></clipPath><clipPath id="game"><rect x="${gameX}" y="${pictureY}" width="${PICTURE_SIZE}" height="${PICTURE_SIZE}" rx="${innerRadius}"/></clipPath></defs>`,
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="${RING_COLOR}"/>`,
    `<image x="0" y="0" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" preserveAspectRatio="none" xlink:href="${assets.background}"/>`,
    `<circle cx="${personCx}" cy="${cy}" r="${outer / 2}" fill="${RING_COLOR}"/>`,
    person,
    `<rect x="${gameOuterX}" y="${top}" width="${outer}" height="${outer}" rx="${outerRadius}" fill="${RING_COLOR}"/>`,
    game,
    corner,
    "</svg>",
  ].join("");
}

// Set by scripts/bundle.mjs (esbuild `define`) to the folder beside the
// handler holding the card's files; undefined when running from source.
declare const __CARD_ASSETS_DIR__: string | undefined;

interface LoadedAssets extends ChallengeCardAssets {
  font: Uint8Array;
}

let loaded: Promise<LoadedAssets | null> | null = null;

function loadAssets(): Promise<LoadedAssets | null> {
  loaded ??= (async () => {
    try {
      const dir =
        typeof __CARD_ASSETS_DIR__ === "string"
          ? join(__dirname, __CARD_ASSETS_DIR__)
          : fileURLToPath(new URL("../../../highscore/public/", import.meta.url));
      const [background, brandIcon, font] = await Promise.all([
        readFile(join(dir, "og-bg.png")),
        readFile(join(dir, "icon-source.png")),
        readFile(join(dir, "fonts", "Inter-700.ttf")),
      ]);
      return {
        background: dataUrl({ contentType: "image/png", body: background }),
        brandIcon: dataUrl({ contentType: "image/png", body: brandIcon }),
        font: new Uint8Array(font),
      };
    } catch (error) {
      logger.error("challenge card assets unavailable", { error });
      loaded = null;
      return null;
    }
  })();
  return loaded;
}

/** The card as a PNG, or null when it can't be drawn (no assets, no renderer). */
export async function renderChallengeCard(input: ChallengeCardInput): Promise<Buffer | null> {
  const assets = await loadAssets();
  if (!assets) return null;
  return rasterizeSvg(buildChallengeCardSvg(input, assets), CARD_WIDTH, [assets.font]);
}
