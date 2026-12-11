import { createHash } from "node:crypto";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  type CardAssets,
  dataUrl,
  escapeXml,
  loadCardAssets,
} from "./cardAssets.js";
import { measureSvgWidth, rasterizeSvg } from "./iconRaster.js";
import { getImageObject, imageStorageAvailable, putImageObject } from "./imageStorage.js";
import { logger } from "./logger.js";

/**
 * HighScore's preview cards that are the brand mark over a line of words: the
 * play link (`/g/:token`, "Play games with Josh"), the friend invite
 * (`/friends/accept/:token`, "Josh wants to be friends") and the site's own
 * card. Drawn here for the same reason as the challenge card
 * (`challengeCard.ts`): a Cloudflare Pages Function has 10 ms of CPU and a
 * card costs hundreds, so the function was killed at random and the edge kept
 * an empty picture for a day.
 *
 * A card depends only on its words, so it is stored under a hash of them
 * (`text-cards/<hash>.png`): everyone named Josh shares one play-link card.
 */

/** Raise when the drawing changes, so stored cards are drawn again. */
const TEXT_CARD_DRAWING = 1;

const PADDING = 80;
const CONTENT_WIDTH = CARD_WIDTH - PADDING * 2;
const ICON = 300;
const ICON_TEXT_GAP = 56;
const TITLE_MAX = 112;
/** A title beside a subtitle is smaller, to leave the subtitle room. */
const TITLE_MAX_WITH_SUBTITLE = 92;
/** Below this a title wraps onto a second line instead of shrinking. */
const TITLE_MIN = 64;
/** Two lines that still do not fit (one very long word) shrink to this. */
const TITLE_FLOOR = 40;
const TITLE_LINE_HEIGHT = 1.05;
const TITLE_COLOR = "#F5F2EE";
const SUBTITLE_SIZE = 40;
const SUBTITLE_GAP = 14;
const SUBTITLE_LINE_HEIGHT = 1.2;
const SUBTITLE_COLOR = "#C9C4BF";
const LETTER_SPACING_EM = -0.02;
// Inter's ascender and descender, in em: where the baseline sits in a line.
const ASCENDER = 0.96875;
const DESCENDER = 0.2415;

function baselineOffset(size: number, lineHeight: number): number {
  return size * ((lineHeight - (ASCENDER + DESCENDER)) / 2 + ASCENDER);
}

function titleText(text: string, size: number, x: number, y: number): string {
  return `<text x="${x}" y="${y.toFixed(1)}" font-family="Inter" font-weight="700" font-size="${size}" letter-spacing="${(size * LETTER_SPACING_EM).toFixed(2)}" fill="${TITLE_COLOR}">${escapeXml(text)}</text>`;
}

/** The width of one title line at `size`, measured with the real font. */
async function titleWidth(text: string, size: number, font: Buffer): Promise<number> {
  const width = await measureSvgWidth(
    `<svg xmlns="http://www.w3.org/2000/svg" width="8000" height="400">${titleText(text, size, 0, 200)}</svg>`,
    [font],
  );
  // Unmeasurable: assume the average glyph, which is what sized these cards before.
  return width ?? Array.from(text).length * 0.56 * size;
}

interface TitleLayout {
  lines: string[];
  size: number;
}

/**
 * One line as large as fits; a title too long for one line at `TITLE_MIN`
 * wraps onto two.
 */
async function layoutTitle(title: string, maxSize: number, font: Buffer): Promise<TitleLayout> {
  // Width is proportional to size, so every line is measured once, at maxSize.
  const widthAtMax = (text: string) => titleWidth(text, maxSize, font);
  const sizeFor = (width: number) =>
    Math.min(maxSize, Math.floor((maxSize * CONTENT_WIDTH) / Math.max(1, width)));

  const single = sizeFor(await widthAtMax(title));
  const words = title.split(" ");
  if (single >= TITLE_MIN || words.length < 2) {
    return { lines: [title], size: Math.max(TITLE_FLOOR, single) };
  }

  // Two lines, split where the longer of the two is shortest.
  let best: { lines: string[]; widest: number } | null = null;
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const widest = Math.max(...(await Promise.all(lines.map(widthAtMax))));
    if (!best || widest < best.widest) best = { lines, widest };
  }
  if (!best) return { lines: [title], size: Math.max(TITLE_FLOOR, single) };
  return {
    lines: best.lines,
    size: Math.max(TITLE_FLOOR, Math.min(TITLE_MIN, sizeFor(best.widest))),
  };
}

export interface TextCardContent {
  title: string;
  /** A second, quieter line. Needs `subtitleFont` (Inter 500). */
  subtitle?: string;
}

/**
 * The card as a PNG, drawn now. Null when it cannot be drawn (no renderer).
 * `subtitleFont` is Inter 500, which is not shipped with the Lambda: only the
 * site's own card has a subtitle, and that one is drawn ahead of time
 * (`scripts/draw-default-card.ts`).
 */
export async function drawTextCard(
  content: TextCardContent,
  options: { assets?: CardAssets; subtitleFont?: Buffer } = {},
): Promise<Buffer | null> {
  const files = options.assets ?? (await loadCardAssets());
  const subtitle = options.subtitleFont ? content.subtitle : undefined;
  const { lines, size } = await layoutTitle(
    content.title,
    subtitle === undefined ? TITLE_MAX : TITLE_MAX_WITH_SUBTITLE,
    files.font,
  );

  const lineHeight = size * TITLE_LINE_HEIGHT;
  const titleHeight = lineHeight * lines.length;
  const subtitleHeight =
    subtitle === undefined ? 0 : SUBTITLE_GAP + SUBTITLE_SIZE * SUBTITLE_LINE_HEIGHT;
  const top = (CARD_HEIGHT - (ICON + ICON_TEXT_GAP + titleHeight + subtitleHeight)) / 2;
  const titleTop = top + ICON + ICON_TEXT_GAP;

  const title = lines
    .map((line, i) =>
      titleText(
        line,
        size,
        PADDING,
        titleTop + lineHeight * i + baselineOffset(size, TITLE_LINE_HEIGHT),
      ),
    )
    .join("\n");
  const subtitleY =
    titleTop + titleHeight + SUBTITLE_GAP + baselineOffset(SUBTITLE_SIZE, SUBTITLE_LINE_HEIGHT);
  const second =
    subtitle === undefined
      ? ""
      : `<text x="${PADDING}" y="${subtitleY.toFixed(1)}" font-family="Inter" font-weight="500" font-size="${SUBTITLE_SIZE}" fill="${SUBTITLE_COLOR}">${escapeXml(subtitle)}</text>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">
<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="#0F0D14"/>
<image width="${CARD_WIDTH}" height="${CARD_HEIGHT}" preserveAspectRatio="none" xlink:href="${dataUrl("image/png", files.background)}"/>
<image x="${PADDING}" y="${top.toFixed(1)}" width="${ICON}" height="${ICON}" xlink:href="${dataUrl("image/png", files.brand)}"/>
${title}
${second}
</svg>`;
  const fonts = options.subtitleFont ? [files.font, options.subtitleFont] : [files.font];
  const png = await rasterizeSvg(svg, CARD_WIDTH, fonts);
  return png && png.byteLength > 0 ? png : null;
}

/**
 * The one-line card for `title`: the stored copy, or drawn now and stored.
 * Null only when it cannot be drawn; the page then shows the static card.
 */
export async function readTextCard(title: string): Promise<Buffer | null> {
  const hash = createHash("sha256")
    .update(JSON.stringify([TEXT_CARD_DRAWING, title]))
    .digest("hex")
    .slice(0, 32);
  const key = `text-cards/${hash}.png`;

  const stored = await getImageObject(key);
  if (stored && stored.byteLength > 0) return stored;

  const startedAt = Date.now();
  const png = await drawTextCard({ title });
  if (!png) return null;
  logger.info("text card drawn", { bytes: png.byteLength, ms: Date.now() - startedAt });
  if (imageStorageAvailable()) {
    await putImageObject(key, png, "image/png").catch((error) => {
      logger.warn("text card not stored", { error });
    });
  }
  return png;
}

// --- The words ---

const NAME_MAX = 20;

/**
 * A name the card can draw, or null. The card has one font, which covers
 * Latin, Cyrillic and Greek; a name in any other script (or with an emoji)
 * would draw as empty boxes, so such a card says the nameless line instead.
 */
function drawableName(name: string | null): string | null {
  const trimmed = name?.trim().replace(/\s+/g, " ") ?? "";
  if (trimmed.length === 0) return null;
  return /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Nd} .,'’\-_!&()]+$/u.test(trimmed)
    ? trimmed
    : null;
}

function truncate(input: string, max: number): string {
  const chars = Array.from(input);
  return chars.length <= max ? input : `${chars.slice(0, max - 1).join("")}…`;
}

/** The play link's card: the sharer's first name only. */
export function playLinkCardTitle(sharerName: string | null): string {
  const first = drawableName(sharerName)?.split(" ")[0];
  return first ? `Play games with ${truncate(first, NAME_MAX)}` : "Play daily games on HighScore";
}

/** The friend invite's card. */
export function friendInviteCardTitle(inviterName: string | null): string {
  const name = drawableName(inviterName);
  return name ? `${truncate(name, NAME_MAX)} wants to be friends` : "Add a friend on HighScore";
}
