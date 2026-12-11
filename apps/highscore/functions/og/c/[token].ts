import { loadOgFonts, OG_CARD_CACHE_CONTROL } from "../../_lib/fonts.js";
import {
  buildChallengeOgImageHtml,
  challengeCardCacheControl,
  fetchChallengeCard,
  OG_CARD_SHORT_CACHE_CONTROL,
  ogAssetsFor,
  type PagesEnv,
} from "../../_lib/og.js";
import { renderOgPng } from "../../_lib/render.js";

interface PagesContext {
  env: PagesEnv;
  params: { token?: string | string[] };
  request: Request;
}

/**
 * The challenge link's preview image. The picture card is drawn by the API
 * (`fetchChallengeCard` says why); this function only passes the finished PNG
 * on and decides how long the edge may keep it. When the API has no card
 * (unknown token, API down) it draws the generic challenge card itself.
 */
export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  const tokenRaw = context.params.token;
  const captured = Array.isArray(tokenRaw) ? tokenRaw[0] : tokenRaw;
  if (!captured) return new Response("not found", { status: 404 });

  const token = captured.replace(/\.(png|webp|jpg|jpeg)$/i, "");
  const card = await fetchChallengeCard(token, context.env);
  if (card) {
    return new Response(card.png, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": challengeCardCacheControl(
          card.version,
          new URL(context.request.url).searchParams.get("v"),
          OG_CARD_CACHE_CONTROL,
        ),
      },
    });
  }

  const fonts = await loadOgFonts(context.env, context.request.url);
  return renderOgPng(
    buildChallengeOgImageHtml(ogAssetsFor(context.request.url)),
    fonts,
    OG_CARD_SHORT_CACHE_CONTROL,
  );
};
