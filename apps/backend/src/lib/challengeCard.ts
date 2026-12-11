import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readGameIcon } from "./gameIcons.js";
import { rasterizeSvg } from "./iconRaster.js";
import { getImageObject, imageStorageAvailable, putImageObject } from "./imageStorage.js";
import { type Image, readImage } from "./images.js";
import { logger } from "./logger.js";

/**
 * The challenge link's preview picture (`/c/:token`): the challenger's photo
 * beside the game's icon, no words. Drawn here and kept in image storage, and
 * served by `GET /v1/challenge-links/:token/card`.
 *
 * It used to be drawn per request by a Cloudflare Pages Function. That costs
 * hundreds of milliseconds of CPU against a 10 ms allowance, so the function
 * was killed at random: a "200 image/png" with an empty body, which the edge
 * then kept for a day (Dec 2026: no thumbnail in Messages). Now the Pages
 * Function only passes these bytes through.
 *
 * The picture depends on who and which game, not on the link or the score, so
 * it is stored under a hash of what it draws
 * (`challenge-cards/<hash>.png`): every link for the same person and game
 * shares one file, and a new photo or icon is a new file.
 */

const CARD_WIDTH = 1200;
const CARD_HEIGHT = 630;

/** Raise when the drawing changes, so stored cards are drawn again. */
const CARD_DRAWING = 1;

const PICTURE = 380;
const RING = 8;
const OVERLAP = 56;
const TILE = PICTURE + RING * 2;
const RING_COLOR = "#0F0D14";
const CORNER_ICON = 96;

// Set by scripts/bundle.mjs to the directory beside the handler that holds
// the card's static files; undefined when running from source, where they are
// read from the HighScore app's own copies (one source of truth).
declare const __CARD_ASSET_DIR__: string | undefined;

const ASSET_FILES = {
  background: "og-bg.png",
  brand: "icon-source.png",
  font: "fonts/Inter-700.ttf",
} as const;

interface CardAssets {
  background: Buffer;
  brand: Buffer;
  font: Buffer;
}

let assets: Promise<CardAssets> | null = null;

function loadAssets(): Promise<CardAssets> {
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

function dataUrl(contentType: string, body: Buffer): string {
  return `data:${contentType};base64,${body.toString("base64")}`;
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The two formats the renderer is known to draw; anything else gets the fallback. */
function drawable(image: Image | null): image is Image {
  return (
    !!image &&
    image.body.byteLength > 0 &&
    (image.contentType === "image/png" || image.contentType === "image/jpeg")
  );
}

/** The letter drawn for a challenger without a photo. The bundled font covers these scripts. */
function initialOf(name: string | null): string {
  const first = Array.from((name ?? "").trim())[0]?.toUpperCase() ?? "";
  return /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Nd}]$/u.test(first) ? first : "?";
}

export interface ChallengeCardSubject {
  challengerId: string;
  challengerName: string | null;
  /** `users.avatar_key`; null = no profile picture. */
  avatarKey: string | null;
  gameId: string;
}

/** The card as an SVG. */
function challengeCardSvg(input: {
  background: string;
  brand: string;
  avatar: string | null;
  initial: string;
  gameIcon: string | null;
}): string {
  const left = (CARD_WIDTH - (TILE * 2 - OVERLAP)) / 2;
  const top = (CARD_HEIGHT - TILE) / 2;
  const personCx = left + TILE / 2;
  const cy = CARD_HEIGHT / 2;
  const gameX = left + TILE - OVERLAP;
  const tileRadius = TILE * 0.23;
  const pictureRadius = PICTURE * 0.22;

  const person = input.avatar
    ? `<image data-card-picture="avatar" x="${personCx - PICTURE / 2}" y="${cy - PICTURE / 2}" width="${PICTURE}" height="${PICTURE}" preserveAspectRatio="xMidYMid slice" clip-path="url(#person)" xlink:href="${input.avatar}"/>`
    : `<circle cx="${personCx}" cy="${cy}" r="${PICTURE / 2}" fill="#3B2F5C"/><text data-card-picture="initial" x="${personCx}" y="${cy}" font-family="Inter" font-weight="700" font-size="190" fill="#F5F2EE" text-anchor="middle" dominant-baseline="central">${escapeXml(input.initial)}</text>`;
  const game = input.gameIcon
    ? `<image data-card-picture="game" x="${gameX + RING}" y="${top + RING}" width="${PICTURE}" height="${PICTURE}" preserveAspectRatio="xMidYMid slice" clip-path="url(#game)" xlink:href="${input.gameIcon}"/>`
    : `<rect x="${gameX + RING}" y="${top + RING}" width="${PICTURE}" height="${PICTURE}" rx="${pictureRadius}" fill="#1F1A2B"/><image data-card-picture="brand" x="${gameX + RING + 50}" y="${top + RING + 50}" width="280" height="280" xlink:href="${input.brand}"/>`;
  // With the game's icon drawn, HighScore's own mark sits in the corner.
  const corner = input.gameIcon
    ? `<image x="${CARD_WIDTH - 56 - CORNER_ICON}" y="${CARD_HEIGHT - 48 - CORNER_ICON}" width="${CORNER_ICON}" height="${CORNER_ICON}" xlink:href="${input.brand}"/>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">
<defs>
<clipPath id="person"><circle cx="${personCx}" cy="${cy}" r="${PICTURE / 2}"/></clipPath>
<clipPath id="game"><rect x="${gameX + RING}" y="${top + RING}" width="${PICTURE}" height="${PICTURE}" rx="${pictureRadius}"/></clipPath>
</defs>
<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="${RING_COLOR}"/>
<image width="${CARD_WIDTH}" height="${CARD_HEIGHT}" preserveAspectRatio="none" xlink:href="${input.background}"/>
<circle cx="${personCx}" cy="${cy}" r="${TILE / 2}" fill="${RING_COLOR}"/>
${person}
<rect x="${gameX}" y="${top}" width="${TILE}" height="${TILE}" rx="${tileRadius}" fill="${RING_COLOR}"/>
${game}
${corner}
</svg>`;
}

export interface ChallengeCard {
  png: Buffer;
  /**
   * False when a picture that should be on the card could not be read (the
   * stored photo is missing, the icon fetch failed): the card is drawn with
   * the fallback, not stored, and must not be cached for long.
   */
  complete: boolean;
}

/**
 * The card for a challenger and a game: the stored copy, or drawn now and
 * stored. Null only when it cannot be drawn at all (no renderer); the caller
 * then has no picture and the page falls back to a static one.
 */
export async function readChallengeCard(
  subject: ChallengeCardSubject,
): Promise<ChallengeCard | null> {
  const [icon, files] = await Promise.all([
    readGameIcon(subject.gameId).catch(() => null),
    loadAssets(),
  ]);
  const gameIcon = drawable(icon) ? icon : null;
  const initial = initialOf(subject.challengerName);
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        CARD_DRAWING,
        subject.challengerId,
        subject.avatarKey ?? `initial:${initial}`,
        subject.gameId,
        gameIcon ? createHash("sha256").update(gameIcon.body).digest("hex") : null,
      ]),
    )
    .digest("hex")
    .slice(0, 32);
  const key = `challenge-cards/${hash}.png`;

  const stored = await getImageObject(key);
  if (stored && stored.byteLength > 0) return { png: stored, complete: true };

  const photo = subject.avatarKey ? await readImage(subject.avatarKey).catch(() => null) : null;
  const avatar = drawable(photo) ? photo : null;
  const startedAt = Date.now();
  const png = await rasterizeSvg(
    challengeCardSvg({
      background: dataUrl("image/png", files.background),
      brand: dataUrl("image/png", files.brand),
      avatar: avatar ? dataUrl(avatar.contentType, avatar.body) : null,
      initial,
      gameIcon: gameIcon ? dataUrl(gameIcon.contentType, gameIcon.body) : null,
    }),
    CARD_WIDTH,
    [files.font],
  );
  if (!png || png.byteLength === 0) return null;

  // A photo in a format the renderer does not draw is a finished card (their
  // initial); a photo or icon that failed to load is not.
  const complete = (!subject.avatarKey || !!photo) && !!icon;
  logger.info("challenge card drawn", {
    challengerId: subject.challengerId,
    gameId: subject.gameId,
    bytes: png.byteLength,
    ms: Date.now() - startedAt,
    complete,
  });
  if (complete && imageStorageAvailable()) {
    await putImageObject(key, png, "image/png").catch((error) => {
      logger.warn("challenge card not stored", { error });
    });
  }
  return { png, complete };
}
