/**
 * Cloudflare Pages helpers for HighScore Open Graph previews.
 *
 * SELF-CONTAINED ON PURPOSE. Pages Functions are bundled outside the pnpm
 * workspace package graph, so importing from @workshop/* can make a Cloudflare
 * build fail even when the monorepo typecheck passes. Keep this file free of
 * workspace imports.
 */

export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

export const HIGH_SCORE_OG_TITLE = "HighScore";
export const HIGH_SCORE_OG_DESCRIPTION = "Compete in daily games";
export const HIGH_SCORE_OG_EMOJI = "🎮";

export const OG_META_SELECTORS = [
  'meta[property="og:type"]',
  'meta[property="og:site_name"]',
  'meta[property="og:url"]',
  'meta[property="og:title"]',
  'meta[property="og:description"]',
  'meta[property="og:image"]',
  'meta[property="og:image:secure_url"]',
  'meta[property="og:image:type"]',
  'meta[property="og:image:width"]',
  'meta[property="og:image:height"]',
  'meta[property="og:image:alt"]',
  'meta[name="twitter:card"]',
  'meta[name="twitter:title"]',
  'meta[name="twitter:description"]',
  'meta[name="twitter:image"]',
  'meta[name="description"]',
] as const;

/**
 * App Links (https://developers.facebook.com/docs/applinks/metadata-reference/)
 * and Apple's Smart App Banner. Meta's in-app browsers (Facebook, Messenger)
 * read `al:*` tags server-side to find a native target, so they must be in the
 * HTML the Pages Function returns — client-rendered tags are never seen.
 * Keep the app id in sync with `HIGHSCORE_APP_STORE_URL` and the scheme with
 * `apps/highscore/app.json` `scheme`.
 */
export const HIGHSCORE_APP_STORE_ID = "6805206753";
export const HIGHSCORE_APP_NAME = "HighScore";
export const HIGHSCORE_NATIVE_SCHEME = "highscore";

/** Default App Links + Smart App Banner tags that route overrides replace. */
export const APP_LINK_META_SELECTORS = [
  'meta[property="al:ios:url"]',
  'meta[property="al:ios:app_store_id"]',
  'meta[property="al:ios:app_name"]',
  'meta[property="al:web:url"]',
  'meta[property="al:web:should_fallback"]',
  'meta[name="apple-itunes-app"]',
] as const;

/** Every default tag a route override strips before appending its own. */
export const ROUTE_META_SELECTORS = [...OG_META_SELECTORS, ...APP_LINK_META_SELECTORS] as const;

export interface AppLinkValues {
  /** In-app path, e.g. `/g/<encoded token>`; becomes `highscore:///g/<token>`. */
  appPath: string;
  /** Exact web URL of the page (`al:web:url`). Omit to default to the page URL. */
  webUrl?: string;
  /**
   * `al:web:should_fallback`. `false` tells Meta's apps not to fall back to the
   * web URL when the app isn't installed (they offer the App Store instead).
   * Omit to leave the spec default (`true`).
   */
  shouldFallback?: boolean;
  /** Smart App Banner `app-argument`; a URL the installed app can open. */
  appArgument?: string;
}

/** `/g/abc` → `highscore:///g/abc` (empty host, matching expo-router's linking). */
export function nativeAppUrl(appPath: string): string {
  const path = appPath.startsWith("/") ? appPath : `/${appPath}`;
  return `${HIGHSCORE_NATIVE_SCHEME}://${path}`;
}

/**
 * App Links tags plus the Smart App Banner. Order matters to Meta's resolver:
 * the iOS url / app_store_id / app_name are zipped by index into one target.
 */
export function buildAppLinkMetaTags(values: AppLinkValues): string {
  const tags = [
    `<meta property="al:ios:url" content="${escapeXml(nativeAppUrl(values.appPath))}" />`,
    `<meta property="al:ios:app_store_id" content="${HIGHSCORE_APP_STORE_ID}" />`,
    `<meta property="al:ios:app_name" content="${HIGHSCORE_APP_NAME}" />`,
  ];
  if (values.webUrl !== undefined) {
    tags.push(`<meta property="al:web:url" content="${escapeXml(values.webUrl)}" />`);
  }
  if (values.shouldFallback !== undefined) {
    tags.push(
      `<meta property="al:web:should_fallback" content="${values.shouldFallback ? "true" : "false"}" />`,
    );
  }
  // `app-argument` is comma-delimited inside `content`; a raw comma would
  // truncate it, so percent-encode any (route paths are already encoded).
  const banner = values.appArgument
    ? `app-id=${HIGHSCORE_APP_STORE_ID}, app-argument=${values.appArgument.replace(/,/g, "%2C")}`
    : `app-id=${HIGHSCORE_APP_STORE_ID}`;
  tags.push(`<meta name="apple-itunes-app" content="${escapeXml(banner)}" />`);
  return tags.join("\n    ");
}

/**
 * Route-specific App Links for a deep-linkable HighScore page (`/g/:token`,
 * `/friends/accept/:token`), taken from the request URL itself: the native
 * target and Smart App Banner argument carry the exact requested path, and
 * `al:web:url` is the exact landing URL (query included). Don't rebuild the
 * path from Pages `params` — those arrive still percent-encoded, so
 * `encodeURIComponent` would double-encode. App-first: no web fallback in
 * Meta's apps (they offer the App Store instead); the page itself still
 * serves the web hand-off to every other client.
 */
export function buildRouteAppLinkTags(requestUrl: string): string {
  const url = new URL(requestUrl);
  const canonical = `${url.origin}${url.pathname}`;
  return buildAppLinkMetaTags({
    appPath: url.pathname,
    webUrl: `${canonical}${url.search}`,
    shouldFallback: false,
    appArgument: canonical,
  });
}

/** Same-origin static assets the card renderer draws. */
export function ogAssetsFor(requestUrl: string): OgAssets {
  return {
    iconUrl: new URL("/icon-source.png", requestUrl).toString(),
    backgroundUrl: new URL("/og-bg.png", requestUrl).toString(),
  };
}

export interface OgAssets {
  /** `/icon-source.png` — the app icon artwork. */
  iconUrl: string;
  /** `/og-bg.png` — pre-rendered background (scripts/build-og-background.mjs). */
  backgroundUrl: string;
}

export interface PagesEnv {
  EXPO_PUBLIC_API_URL?: string;
  ASSETS: { fetch: (request: Request | string) => Promise<Response> };
}

export interface FriendInvitePreview {
  inviterName: string | null;
}

export interface GameSharePreview {
  sharerName: string | null;
}

export interface OgMetaValues {
  title: string;
  description: string;
  url: string;
  image: string;
}

interface ImageVariant {
  title: string;
  /** Second text line. Omit for a single-line card. */
  subtitle?: string;
  /** Character cap before an ellipsis. */
  titleMax?: number;
}

const DEFAULT_IMAGE_VARIANT: ImageVariant = {
  title: HIGH_SCORE_OG_TITLE,
  subtitle: HIGH_SCORE_OG_DESCRIPTION,
};

const FRIEND_OG_FALLBACK_TITLE = "Add a friend on HighScore";

/** The link title shown under the thumbnail. Kept name-free on purpose. */
const GAME_SHARE_OG_TITLE = "Play daily games on HighScore";
/** Longest first name the single-line card will render before an ellipsis. */
const GAME_SHARE_NAME_MAX = 20;

export function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Escape text that sits between tags in a card. Satori's HTML parser (via
 * workers-og) decodes `&amp;` / `&lt;` / `&gt;` but prints numeric entities
 * like `&#39;` literally, so an apostrophe ("O'Brien") must stay a raw `'`
 * here. Quotes are harmless outside attributes.
 */
export function escapeCardText(input: string): string {
  return input.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function truncate(input: string, max: number): string {
  const chars = Array.from(input);
  if (chars.length <= max) return input;
  return `${chars.slice(0, max - 1).join("")}…`;
}

export function buildMetaTagsRaw(values: OgMetaValues): string {
  const safeTitle = escapeXml(values.title);
  const safeDescription = escapeXml(values.description);
  const safeUrl = escapeXml(values.url);
  const safeImage = escapeXml(values.image);

  return [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${HIGH_SCORE_OG_TITLE}" />`,
    `<meta property="og:url" content="${safeUrl}" />`,
    `<meta property="og:title" content="${safeTitle}" />`,
    `<meta property="og:description" content="${safeDescription}" />`,
    `<meta property="og:image" content="${safeImage}" />`,
    `<meta property="og:image:secure_url" content="${safeImage}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:image:width" content="${OG_IMAGE_WIDTH}" />`,
    `<meta property="og:image:height" content="${OG_IMAGE_HEIGHT}" />`,
    `<meta property="og:image:alt" content="${safeTitle}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${safeTitle}" />`,
    `<meta name="twitter:description" content="${safeDescription}" />`,
    `<meta name="twitter:image" content="${safeImage}" />`,
    `<meta name="description" content="${safeDescription}" />`,
  ].join("\n    ");
}

export function buildDefaultMetaTags(origin: string): string {
  return buildMetaTagsRaw({
    title: HIGH_SCORE_OG_TITLE,
    description: HIGH_SCORE_OG_DESCRIPTION,
    url: origin,
    image: `${origin}/og/default.png`,
  });
}

function friendName(preview: FriendInvitePreview | null): string | null {
  const name = preview?.inviterName?.trim();
  return name && name.length > 0 ? name : null;
}

export function buildFriendOgTitle(preview: FriendInvitePreview | null): string {
  const name = friendName(preview);
  return name ? `${name} wants to be friends` : FRIEND_OG_FALLBACK_TITLE;
}

export function buildFriendOgDescription(preview: FriendInvitePreview | null): string {
  const name = friendName(preview);
  return name
    ? `${name} invited you to HighScore. Accept to compare your daily game scores.`
    : "You've been invited to HighScore. Accept to compare your daily game scores.";
}

export function buildFriendMetaTags(
  preview: FriendInvitePreview | null,
  opts: { pageUrl: string; imageUrl: string },
): string {
  return buildMetaTagsRaw({
    title: buildFriendOgTitle(preview),
    description: buildFriendOgDescription(preview),
    url: opts.pageUrl,
    image: opts.imageUrl,
  });
}

export function buildGameShareOgTitle(_preview: GameSharePreview | null): string {
  return GAME_SHARE_OG_TITLE;
}

export function buildGameShareOgDescription(preview: GameSharePreview | null): string {
  const name = gameSharerName(preview);
  return name
    ? `${name} is playing daily games on HighScore. Join to compare your scores.`
    : "Join HighScore to play daily games and compare scores with friends.";
}

export function buildGameShareMetaTags(
  preview: GameSharePreview | null,
  opts: { pageUrl: string; imageUrl: string },
): string {
  return buildMetaTagsRaw({
    title: buildGameShareOgTitle(preview),
    description: buildGameShareOgDescription(preview),
    url: opts.pageUrl,
    image: opts.imageUrl,
  });
}

function gameSharerName(preview: GameSharePreview | null): string | null {
  const name = preview?.sharerName?.trim();
  return name && name.length > 0 ? name : null;
}

/** First whitespace-delimited word of the sharer's display name. */
function gameSharerFirstName(preview: GameSharePreview | null): string | null {
  const name = gameSharerName(preview);
  if (!name) return null;
  const [first] = name.split(/\s+/);
  return first && first.length > 0 ? truncate(first, GAME_SHARE_NAME_MAX) : null;
}

/** The single text line rendered inside the play-link thumbnail. */
export function buildGameShareThumbnailTitle(preview: GameSharePreview | null): string {
  const first = gameSharerFirstName(preview);
  return first ? `Play games with ${first}` : GAME_SHARE_OG_TITLE;
}

const CARD_PADDING = 80;
const CONTENT_WIDTH = OG_IMAGE_WIDTH - CARD_PADDING * 2;
const ICON_SIZE = 300;
const ICON_TEXT_GAP = 56;
// Inter Bold averages ~0.56em per glyph at letter-spacing -0.02em; size the
// title so one line spans the content width, within [64, 112]px.
const TITLE_EM_PER_CHAR = 0.56;
const TITLE_MIN_PX = 64;
const TITLE_MAX_PX = 112;

function fitTitleSize(text: string): number {
  const chars = Math.max(1, Array.from(text).length);
  const fit = CONTENT_WIDTH / (chars * TITLE_EM_PER_CHAR);
  return Math.round(Math.min(TITLE_MAX_PX, Math.max(TITLE_MIN_PX, fit)));
}

function renderImageHtml(variant: ImageVariant, assets: OgAssets): string {
  const title = escapeCardText(truncate(variant.title, variant.titleMax ?? 28));
  // A two-line card has to leave room for the subtitle under a 300px icon.
  const titleSize = Math.min(fitTitleSize(title), variant.subtitle === undefined ? Infinity : 92);
  const subtitle =
    variant.subtitle === undefined
      ? ""
      : `\n    <div style="display: flex; flex-shrink: 0; margin-top: 14px; font-size: 40px; font-weight: 500; color: #C9C4BF; line-height: 1.2;">${escapeCardText(variant.subtitle)}</div>`;

  // The background is a pre-rendered raster (OKLab-blended, dithered) rather
  // than CSS gradients: Satori/resvg interpolate gradients in sRGB with no
  // dither, which bands and greys out on a dark card.
  return `
<div style="display: flex; position: relative; width: ${OG_IMAGE_WIDTH}px; height: ${OG_IMAGE_HEIGHT}px; background: #0F0D14; color: #F5F2EE; font-family: 'Inter', sans-serif; overflow: hidden;">
  <img data-og-background src="${escapeXml(assets.backgroundUrl)}" width="${OG_IMAGE_WIDTH}" height="${OG_IMAGE_HEIGHT}" style="position: absolute; top: 0; left: 0; width: ${OG_IMAGE_WIDTH}px; height: ${OG_IMAGE_HEIGHT}px;" />
  <div style="display: flex; flex-direction: column; justify-content: center; position: absolute; top: 0; left: 0; width: ${OG_IMAGE_WIDTH}px; height: ${OG_IMAGE_HEIGHT}px; padding: ${CARD_PADDING}px; box-sizing: border-box;">
    ${renderBrandIconHtml(assets.iconUrl, ICON_SIZE)}
    <div style="display: flex; flex-shrink: 0; margin-top: ${ICON_TEXT_GAP}px; font-size: ${titleSize}px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.05;">${title}</div>${subtitle}
  </div>
</div>`.trim();
}

function renderBrandIconHtml(iconUrl: string, size: number): string {
  return `<img data-brand-icon="highscore" src="${escapeXml(iconUrl)}" width="${size}" height="${size}" style="width: ${size}px; height: ${size}px; flex-shrink: 0; object-fit: contain;" />`;
}

export function buildDefaultOgImageHtml(assets: OgAssets): string {
  return renderImageHtml(DEFAULT_IMAGE_VARIANT, assets);
}

export function buildFriendOgImageHtml(
  preview: FriendInvitePreview | null,
  assets: OgAssets,
): string {
  const name = friendName(preview);
  return renderImageHtml(
    {
      title: name ? `${truncate(name, 20)} wants to be friends` : "Add a friend on HighScore",
      titleMax: 48,
    },
    assets,
  );
}

export function buildGameShareOgImageHtml(
  preview: GameSharePreview | null,
  assets: OgAssets,
): string {
  // App icon + one line ("Play games with <first name>"). No subtitle.
  return renderImageHtml(
    {
      title: buildGameShareThumbnailTitle(preview),
      titleMax: 64,
    },
    assets,
  );
}

export async function fetchFriendInvitePreview(
  token: string,
  env: PagesEnv,
): Promise<FriendInvitePreview | null> {
  const apiUrl = env.EXPO_PUBLIC_API_URL;
  if (!apiUrl) return null;
  try {
    const response = await fetch(
      `${apiUrl.replace(/\/$/, "")}/v1/friends/requests/${encodeURIComponent(token)}`,
      { headers: { Accept: "application/json" }, cf: { cacheTtl: 60 } } as RequestInit,
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { inviter?: { displayName?: unknown } };
    const displayName = body.inviter?.displayName;
    return { inviterName: typeof displayName === "string" ? displayName : null };
  } catch {
    return null;
  }
}

export async function fetchGameSharePreview(
  token: string,
  env: PagesEnv,
): Promise<GameSharePreview | null> {
  const apiUrl = env.EXPO_PUBLIC_API_URL;
  if (!apiUrl) return null;
  try {
    const response = await fetch(
      `${apiUrl.replace(/\/$/, "")}/v1/game-share/${encodeURIComponent(token)}`,
      { headers: { Accept: "application/json" }, cf: { cacheTtl: 60 } } as RequestInit,
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { user?: { displayName?: unknown } };
    const displayName = body.user?.displayName;
    return { sharerName: typeof displayName === "string" ? displayName : null };
  } catch {
    return null;
  }
}

// --- Challenge links (`/c/:token`, pokes v2) ---

export interface ChallengePreview {
  challengerName: string | null;
  gameTitle: string;
  /**
   * The challenger's score for the link's day, server-formatted (`937`,
   * `0:42`), only while that day is current; null = no score to beat.
   */
  scoreDisplay: string | null;
  /**
   * The API's `cardVersion`: changes whenever what the card draws changes.
   * Null from an older API.
   */
  cardVersion?: string | null;
  /** For the picture card: whose photo and which game's icon to draw. */
  challengerId?: string | null;
  /** Null = the challenger has no profile picture. */
  avatarVersion?: string | null;
  gameId?: string | null;
}

/**
 * The image URL the `/c` page names in `og:image`: `?v=<cardVersion>` makes a
 * new cache entry whenever the card's content changes (the image function
 * ignores the parameter). No version (fallback card, older API): the bare URL.
 */
export function challengeCardImageUrl(
  origin: string,
  token: string,
  preview: ChallengePreview | null,
): string {
  const base = `${origin}/og/c/${encodeURIComponent(token)}.png`;
  return preview?.cardVersion ? `${base}?v=${encodeURIComponent(preview.cardVersion)}` : base;
}

/** A card that may change under the same URL (no `?v=`, or the fallback) is held briefly. */
export const OG_CARD_SHORT_CACHE_CONTROL = "public, max-age=300, s-maxage=300";

/**
 * The challenge image's `Cache-Control`: the day-long card cache only for a
 * resolved card requested under its version; a fallback card (API down, rate
 * limited) or an unversioned URL must never stick for a day.
 */
export function challengeCardCacheControl(
  preview: ChallengePreview | null,
  requestedVersion: string | null,
  longCacheControl: string,
): string {
  if (!preview?.cardVersion || requestedVersion !== preview.cardVersion) {
    return OG_CARD_SHORT_CACHE_CONTROL;
  }
  return longCacheControl;
}

/** The card when the link can't be resolved (API down, unknown token). */
export const CHALLENGE_OG_FALLBACK_TITLE = "Take the challenge on HighScore";
const CHALLENGE_GAME_MAX = 28;

/** The challenger's first name, or null when the link carries none. */
function challengerFirstName(preview: ChallengePreview): string | null {
  return gameSharerFirstName({ sharerName: preview.challengerName });
}

/**
 * The two lines of the text card. A shared link shows three texts stacked:
 * the sender's message (`challengeShareText` in the app), this card, and the
 * link title under it (`buildChallengeOgTitle`), and none repeats another.
 * With a current score: "{name} challenged you" / "Beat {score} in {game}"
 * (operator's wording). Unresolved: a generic challenge card (never the
 * default brand card). Null = no text: a resolved link without a score is the
 * picture card (`buildChallengeOgImageHtml`), and its words are the link title.
 */
export function buildChallengeThumbnail(preview: ChallengePreview | null): {
  title: string;
  subtitle: string;
} | null {
  if (!preview) return { title: CHALLENGE_OG_FALLBACK_TITLE, subtitle: HIGH_SCORE_OG_DESCRIPTION };
  if (!preview.scoreDisplay) return null;
  return {
    title: `${challengerFirstName(preview) ?? "A friend"} challenged you`,
    subtitle: `Beat ${preview.scoreDisplay} in ${truncate(preview.gameTitle, CHALLENGE_GAME_MAX)}`,
  };
}

/** The link title under a card that already names the challenger and the score. */
export const CHALLENGE_OG_TITLE = "Play and compare scores";

/**
 * Link title under the thumbnail (also the page `<title>`). Under the text
 * card: what HighScore does, not the card again. Under the picture card,
 * which has no words: who wants to play what.
 */
export function buildChallengeOgTitle(preview: ChallengePreview | null): string {
  if (!preview) return CHALLENGE_OG_FALLBACK_TITLE;
  if (preview.scoreDisplay) return CHALLENGE_OG_TITLE;
  const game = truncate(preview.gameTitle, CHALLENGE_GAME_MAX);
  return `${challengerFirstName(preview) ?? "A friend"} wants to play ${game}`;
}

export function buildChallengeOgDescription(preview: ChallengePreview | null): string {
  if (!preview) return "Play today's daily game and compare scores with friends on HighScore.";
  return preview.scoreDisplay
    ? `${preview.scoreDisplay} to beat. Play today's ${preview.gameTitle} on HighScore.`
    : `Play today's ${preview.gameTitle} and compare scores on HighScore.`;
}

export function buildChallengeMetaTags(
  preview: ChallengePreview | null,
  opts: { pageUrl: string; imageUrl: string },
): string {
  return buildMetaTagsRaw({
    title: buildChallengeOgTitle(preview),
    description: buildChallengeOgDescription(preview),
    url: opts.pageUrl,
    image: opts.imageUrl,
  });
}

/** The pictures the picture card draws, as `data:` URLs; null = draw the fallback. */
export interface ChallengeCardPictures {
  avatar: string | null;
  gameIcon: string | null;
}

/**
 * Where the picture card's two pictures come from: both from our own API (the
 * game icon is the backend's cached copy, never the game's site). Null for a
 * card that draws no pictures, and per picture when there is none to fetch.
 */
export function challengeCardPictureUrls(
  preview: ChallengePreview | null,
  apiUrl: string | undefined,
): { avatar: string | null; gameIcon: string | null } | null {
  if (!preview || preview.scoreDisplay || !apiUrl) return null;
  const api = apiUrl.replace(/\/$/, "");
  return {
    avatar:
      preview.challengerId && preview.avatarVersion
        ? `${api}/v1/users/${encodeURIComponent(preview.challengerId)}/avatar?v=${encodeURIComponent(preview.avatarVersion)}`
        : null,
    gameIcon: preview.gameId ? `${api}/v1/game-icons/${encodeURIComponent(preview.gameId)}` : null,
  };
}

const CARD_PICTURE_TIMEOUT_MS = 2500;
const CARD_PICTURE_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Fetches one picture for a card as a `data:` URL. Null on anything but a PNG
 * or JPEG in time (the two formats the renderer is known to draw), so a slow
 * or broken picture costs the card its fallback, never the card.
 */
export async function loadCardPicture(url: string | null): Promise<string | null> {
  if (!url) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CARD_PICTURE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cf: { cacheTtl: 86400 },
    } as RequestInit);
    if (!response.ok) return null;
    const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
    if (type !== "image/png" && type !== "image/jpeg") return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > CARD_PICTURE_MAX_BYTES) return null;
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return `data:${type};base64,${btoa(binary)}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const PICTURE_SIZE = 380;
const PICTURE_RING = 8;
const PICTURE_OVERLAP = 56;
const PICTURE_RING_COLOR = "#0F0D14";
const PICTURE_CORNER_ICON = 96;

/** One picture tile: a ring in the card's colour so the two read as overlapping. */
function renderPictureTile(inner: string, radius: string, marginLeft: number): string {
  const outer = PICTURE_SIZE + PICTURE_RING * 2;
  return `<div style="display: flex; flex-shrink: 0; align-items: center; justify-content: center; width: ${outer}px; height: ${outer}px; margin-left: ${marginLeft}px; border-radius: ${radius}; background: ${PICTURE_RING_COLOR};">${inner}</div>`;
}

/**
 * The picture card: the challenger's photo beside the game's icon, no words
 * (text in a preview image shrinks until it is unreadable; the link title
 * says "{name} wants to play {game}"). No photo: their initial in a circle.
 * No game icon: the HighScore icon takes its place, and the corner mark goes.
 */
function renderChallengePictureHtml(
  preview: ChallengePreview,
  assets: OgAssets,
  pictures: ChallengeCardPictures,
): string {
  const size = `width: ${PICTURE_SIZE}px; height: ${PICTURE_SIZE}px;`;
  const initial = Array.from(challengerFirstName(preview) ?? "")[0]?.toUpperCase() ?? "?";
  const person = pictures.avatar
    ? `<img data-card-picture="avatar" src="${escapeXml(pictures.avatar)}" width="${PICTURE_SIZE}" height="${PICTURE_SIZE}" style="${size} border-radius: 50%; object-fit: cover;" />`
    : `<div data-card-picture="initial" style="display: flex; align-items: center; justify-content: center; ${size} border-radius: 50%; background: #3B2F5C; font-size: 190px; font-weight: 700;">${escapeCardText(initial)}</div>`;
  const game = pictures.gameIcon
    ? `<img data-card-picture="game" src="${escapeXml(pictures.gameIcon)}" width="${PICTURE_SIZE}" height="${PICTURE_SIZE}" style="${size} border-radius: 22%; object-fit: cover;" />`
    : `<div data-card-picture="brand" style="display: flex; align-items: center; justify-content: center; ${size} border-radius: 22%; background: #1F1A2B;">${renderBrandIconHtml(assets.iconUrl, 280)}</div>`;
  const corner = pictures.gameIcon
    ? `\n  <div style="display: flex; position: absolute; right: 56px; bottom: 48px;">${renderBrandIconHtml(assets.iconUrl, PICTURE_CORNER_ICON)}</div>`
    : "";

  return `
<div style="display: flex; position: relative; width: ${OG_IMAGE_WIDTH}px; height: ${OG_IMAGE_HEIGHT}px; background: #0F0D14; color: #F5F2EE; font-family: 'Inter', sans-serif; overflow: hidden;">
  <img data-og-background src="${escapeXml(assets.backgroundUrl)}" width="${OG_IMAGE_WIDTH}" height="${OG_IMAGE_HEIGHT}" style="position: absolute; top: 0; left: 0; width: ${OG_IMAGE_WIDTH}px; height: ${OG_IMAGE_HEIGHT}px;" />
  <div style="display: flex; align-items: center; justify-content: center; position: absolute; top: 0; left: 0; width: ${OG_IMAGE_WIDTH}px; height: ${OG_IMAGE_HEIGHT}px;">
    ${renderPictureTile(person, "50%", 0)}
    ${renderPictureTile(game, "23%", -PICTURE_OVERLAP)}
  </div>${corner}
</div>`.trim();
}

export function buildChallengeOgImageHtml(
  preview: ChallengePreview | null,
  assets: OgAssets,
  pictures: ChallengeCardPictures = { avatar: null, gameIcon: null },
): string {
  const text = buildChallengeThumbnail(preview);
  if (preview && !text) return renderChallengePictureHtml(preview, assets, pictures);
  return renderImageHtml({ ...(text ?? DEFAULT_IMAGE_VARIANT), titleMax: 52 }, assets);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export async function fetchChallengePreview(
  token: string,
  env: PagesEnv,
): Promise<ChallengePreview | null> {
  const apiUrl = env.EXPO_PUBLIC_API_URL;
  if (!apiUrl) return null;
  try {
    // `src=card` tags the backend's `challenge link resolved` funnel line.
    const response = await fetch(
      `${apiUrl.replace(/\/$/, "")}/v1/challenge-links/${encodeURIComponent(token)}?src=card`,
      { headers: { Accept: "application/json" }, cf: { cacheTtl: 60 } } as RequestInit,
    );
    if (!response.ok) return null;
    const body = (await response.json()) as {
      challenger?: { displayName?: unknown; userId?: unknown; avatarVersion?: unknown };
      game?: { title?: unknown; id?: unknown };
      score?: { display?: unknown } | null;
      cardVersion?: unknown;
    };
    const gameTitle = body.game?.title;
    if (typeof gameTitle !== "string") return null;
    const displayName = body.challenger?.displayName;
    const scoreDisplay = body.score?.display;
    return {
      challengerName: typeof displayName === "string" ? displayName : null,
      gameTitle,
      scoreDisplay: typeof scoreDisplay === "string" ? scoreDisplay : null,
      cardVersion: typeof body.cardVersion === "string" ? body.cardVersion : null,
      challengerId: text(body.challenger?.userId),
      avatarVersion: text(body.challenger?.avatarVersion),
      gameId: text(body.game?.id),
    };
  } catch {
    return null;
  }
}
