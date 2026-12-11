import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The static files every HighScore preview card draws (the background, the
 * brand mark, the title font), and the card's size. Shared by the challenge
 * card (`challengeCard.ts`) and the text cards (`textCard.ts`).
 */

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

// Set by scripts/bundle.mjs to the directory beside the handler that holds
// the cards' static files; undefined when running from source, where they are
// read from the HighScore app's own copies (one source of truth).
declare const __CARD_ASSET_DIR__: string | undefined;

const ASSET_FILES = {
  background: "og-bg.png",
  brand: "icon-source.png",
  font: "fonts/Inter-700.ttf",
} as const;

export interface CardAssets {
  background: Buffer;
  brand: Buffer;
  /** Inter 700: the only font a card drawn in production can use. */
  font: Buffer;
}

let assets: Promise<CardAssets> | null = null;

export function loadCardAssets(): Promise<CardAssets> {
  assets ??= (async () => {
    const dir =
      typeof __CARD_ASSET_DIR__ === "string"
        ? join(__dirname, __CARD_ASSET_DIR__)
        : fileURLToPath(new URL("../../../highscore/public/", import.meta.url));
    const [background, brand, font] = await Promise.all([
      readFile(join(dir, ASSET_FILES.background)),
      readFile(join(dir, ASSET_FILES.brand)),
      readFile(join(dir, ASSET_FILES.font)),
    ]);
    return { background, brand, font };
  })();
  // A failed read is not kept: the next card tries again.
  assets.catch(() => {
    assets = null;
  });
  return assets;
}

export function dataUrl(contentType: string, body: Buffer): string {
  return `data:${contentType};base64,${body.toString("base64")}`;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * A finished card whose URL changes when its drawing does is kept for a day
 * and served stale for a month while the edge fetches a new copy.
 */
export const CARD_CACHE_LONG =
  "public, max-age=86400, s-maxage=86400, stale-while-revalidate=2592000";
/** A card that may change under the same URL is held briefly. */
export const CARD_CACHE_SHORT = "public, max-age=300, s-maxage=300";
