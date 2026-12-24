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

/** The card when the link can't be resolved (API down, unknown token). */
export const CHALLENGE_OG_FALLBACK_TITLE = "Take the challenge on HighScore";
const CHALLENGE_GAME_MAX = 28;

/** The challenger's first name, or null when the link carries none. */
function challengerFirstName(preview: ChallengePreview): string | null {
  return gameSharerFirstName({ sharerName: preview.challengerName });
}

/**
 * Link title under the thumbnail (also the page `<title>`). The picture card
 * has no words, so this line carries them: who, which game, and the score to
 * beat when the link has one. A shared link shows the sender's message
 * (`challengeShareText` in the app) above the card and this under it, and the
 * two never say the same thing.
 */
export function buildChallengeOgTitle(preview: ChallengePreview | null): string {
  if (!preview) return CHALLENGE_OG_FALLBACK_TITLE;
  const name = challengerFirstName(preview) ?? "A friend";
  const game = truncate(preview.gameTitle, CHALLENGE_GAME_MAX);
  return preview.scoreDisplay
    ? `${name} scored ${preview.scoreDisplay} in ${game}. Can you beat it?`
    : `${name} wants to play ${game}`;
}

export function buildChallengeOgDescription(preview: ChallengePreview | null): string {
  if (!preview) return "Play today's game and compare scores with friends on HighScore.";
  // The title already carries the score to beat; don't say it twice.
  return preview.scoreDisplay
    ? `Play today's ${preview.gameTitle} on HighScore.`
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

const CARD_FETCH_TIMEOUT_MS = 12_000;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

/** The pre-drawn HighScore card (`public/og/default.png`), served as a file. */
export const DEFAULT_CARD_PATH = "/og/default.png";

/**
 * A preview picture from the backend, which draws and stores every card that
 * depends on who shared the link, passed on with the backend's
 * `Cache-Control`. Nothing is drawn in a Pages Function: it gets 10 ms of CPU
 * and a card costs hundreds, so a function that drew was killed at random and
 * the edge kept its empty picture for a day (Dec 2026).
 *
 * Null for anything that is not a whole PNG (unknown link, API down, an empty
 * or cut-off body), so a bad answer is never the picture the edge keeps. The
 * body is read here on purpose: that is the only way to know it arrived whole,
 * and copying it costs about a millisecond.
 */
async function passThroughCard(
  apiUrl: string | undefined,
  apiPath: string,
): Promise<Response | null> {
  if (!apiUrl) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CARD_FETCH_TIMEOUT_MS);
  try {
    const upstream = await fetch(`${apiUrl.replace(/\/$/, "")}${apiPath}`, {
      headers: { Accept: "image/png" },
      signal: controller.signal,
    });
    if (!upstream.ok) return null;
    const body = new Uint8Array(await upstream.arrayBuffer());
    if (body.byteLength < 64 || !PNG_MAGIC.every((byte, i) => body[i] === byte)) return null;
    return new Response(body, {
      headers: {
        "Cache-Control": upstream.headers.get("Cache-Control") ?? OG_CARD_SHORT_CACHE_CONTROL,
        "Content-Length": String(body.byteLength),
        "Content-Type": "image/png",
      },
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface CardContext {
  env: PagesEnv;
  params: { token?: string | string[] };
  request: Request;
}

/**
 * The whole of an `/og/<kind>/<token>.png` function: the backend's card for
 * the token (`apiPath` builds its path from the encoded token), or the static
 * `fallbackPath` card, held briefly, when the backend has none.
 */
export async function serveTokenCard(
  context: CardContext,
  apiPath: (encodedToken: string) => string,
  fallbackPath: string = DEFAULT_CARD_PATH,
): Promise<Response> {
  const raw = context.params.token;
  const captured = Array.isArray(raw) ? raw[0] : raw;
  if (!captured) return new Response("not found", { status: 404 });

  const token = captured.replace(/\.(png|webp|jpg|jpeg)$/i, "");
  const card = await passThroughCard(
    context.env.EXPO_PUBLIC_API_URL,
    apiPath(encodeURIComponent(token)),
  );
  if (card) return card;

  const fallback = await context.env.ASSETS.fetch(
    new URL(fallbackPath, context.request.url).toString(),
  );
  return new Response(fallback.body, {
    status: fallback.ok ? 200 : 503,
    headers: { "Cache-Control": OG_CARD_SHORT_CACHE_CONTROL, "Content-Type": "image/png" },
  });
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
      challenger?: { displayName?: unknown };
      game?: { title?: unknown };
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
    };
  } catch {
    return null;
  }
}
