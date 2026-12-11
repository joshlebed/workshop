// Challenge link (`/c/:token`, pokes v2): the HTML shell with this link's OG /
// Twitter tags and App Links, one tag per property. A missing or failed
// preview still renders the generic challenge card, never the brand default.
import {
  buildChallengeMetaTags,
  buildChallengeOgTitle,
  buildRouteAppLinkTags,
  challengeCardImageUrl,
  fetchChallengePreview,
  type PagesEnv,
  ROUTE_META_SELECTORS,
} from "../_lib/og.js";

interface PagesContext {
  request: Request;
  env: PagesEnv;
  params: { token?: string | string[] };
  next: () => Promise<Response>;
}

export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  const tokenRaw = context.params.token;
  const token = Array.isArray(tokenRaw) ? tokenRaw[0] : tokenRaw;
  if (!token) return context.next();

  const preview = await fetchChallengePreview(token, context.env);
  const assetResponse = await context.env.ASSETS.fetch(
    new URL("/index.html", context.request.url).toString(),
  );
  if (!assetResponse.ok) return context.next();

  const url = new URL(context.request.url);
  const origin = url.origin;
  const encodedToken = encodeURIComponent(token);
  // Diagnostic (Dec 2026): an iPhone with the app installed shows no preview
  // picture for anything on highscore.live, while the same card on
  // highscore.pages.dev shows. `?ogimg=alt` names the picture on that domain
  // so the fix can be tried on a phone before it is the default. Remove once
  // the cause is settled.
  const imageOrigin =
    url.hostname === "highscore.live" && url.searchParams.get("ogimg") === "alt"
      ? "https://highscore.pages.dev"
      : origin;
  const meta = buildChallengeMetaTags(preview, {
    pageUrl: `${origin}/c/${encodedToken}`,
    imageUrl: challengeCardImageUrl(imageOrigin, token, preview),
  });
  const appLinks = buildRouteAppLinkTags(context.request.url);
  const title = `${buildChallengeOgTitle(preview)} · HighScore`;

  const rewriter = new HTMLRewriter();
  // Strip every default OG / App Links / Smart Banner tag so each property
  // appears once, with this route's value.
  for (const selector of ROUTE_META_SELECTORS) {
    rewriter.on(selector, {
      element(element) {
        element.remove();
      },
    });
  }
  rewriter
    .on("title", {
      element(element) {
        element.setInnerContent(title);
      },
    })
    .on("head", {
      element(element) {
        element.append(`${meta}\n    ${appLinks}`, { html: true });
      },
    });

  return rewriter.transform(assetResponse);
};
