/**
 * Apple App Site Association document for HighScore Universal Links.
 *
 * The app claims every path on highscore.live except the ones listed in
 * `WEB_ONLY_PATHS`, so a new kind of link opens the app the day it ships. A
 * path-by-path list did not: iPhones cache this document (fetched when the
 * app is installed or updated, then about weekly), so `/c/*` links opened
 * Safari for days after the path was added.
 *
 * iOS takes the first component that matches, so the exclusions come first
 * and the catch-all last. A binary opened with a path it has no screen for
 * lands on home with an "Open in browser" offer (`app/+not-found.tsx`).
 */
const APP_ID = "Q65U6C65ZZ.live.highscore.app";

/**
 * Paths that stay in the browser. `/support`, `/privacy` and `/terms` are the
 * URLs registered in App Store Connect, where a reviewer expects a web page;
 * the rest are not pages (the API proxy, card images, static files). A pattern
 * is exact, so a page is listed with and without its trailing slash.
 */
export const WEB_ONLY_PATHS = [
  "/support",
  "/support/",
  "/privacy",
  "/privacy/",
  "/terms",
  "/terms/",
  "/api/*",
  "/og/*",
  "/.well-known/*",
  "/_expo/*",
  "/assets/*",
  "/fonts/*",
  "/*.png",
  "/*.ico",
  "/*.html",
] as const;

/** Any link with this query parameter stays in the browser (`?noapp=1`), whatever its path. */
export const STAY_ON_WEB_PARAM = "noapp";

export const AASA = {
  applinks: {
    details: [
      {
        appIDs: [APP_ID],
        components: [
          { "?": { [STAY_ON_WEB_PARAM]: "?*" }, exclude: true },
          ...WEB_ONLY_PATHS.map((path) => ({ "/": path, exclude: true })),
          { "/": "/*" },
        ],
      },
    ],
  },
};

export const onRequestGet = (): Response =>
  new Response(JSON.stringify(AASA), {
    headers: {
      "content-type": "application/json",
      "cache-control": "public, max-age=3600",
    },
  });
