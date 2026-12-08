import { ImageResponse } from "workers-og";
import { loadOgFonts, OG_CARD_CACHE_CONTROL } from "../../_lib/fonts.js";
import {
  buildChallengeOgImageHtml,
  challengeCardCacheControl,
  challengeCardPictureUrls,
  fetchChallengePreview,
  loadCardPicture,
  OG_CARD_SHORT_CACHE_CONTROL,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  ogAssetsFor,
  type PagesEnv,
} from "../../_lib/og.js";

interface PagesContext {
  env: PagesEnv;
  params: { token?: string | string[] };
  request: Request;
}

export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  const tokenRaw = context.params.token;
  const captured = Array.isArray(tokenRaw) ? tokenRaw[0] : tokenRaw;
  if (!captured) return new Response("not found", { status: 404 });

  const token = captured.replace(/\.(png|webp|jpg|jpeg)$/i, "");
  // The API round-trip and the font load are independent — overlap them.
  const [preview, fonts] = await Promise.all([
    fetchChallengePreview(token, context.env),
    loadOgFonts(context.env, context.request.url),
  ]);
  // Fetched here, not by the renderer, so a missing or slow picture falls
  // back to a drawn one instead of failing the card.
  const urls = challengeCardPictureUrls(preview, context.env.EXPO_PUBLIC_API_URL);
  const [avatar, gameIcon] = await Promise.all([
    loadCardPicture(urls?.avatar ?? null),
    loadCardPicture(urls?.gameIcon ?? null),
  ]);
  const pictureMissed = (!!urls?.avatar && !avatar) || (!!urls?.gameIcon && !gameIcon);
  const html = buildChallengeOgImageHtml(preview, ogAssetsFor(context.request.url), {
    avatar,
    gameIcon,
  });

  return new ImageResponse(html, {
    width: OG_IMAGE_WIDTH,
    height: OG_IMAGE_HEIGHT,
    format: "png",
    fonts,
    headers: {
      // A card drawn with a fallback because a picture did not load in time
      // must not be the one the edge keeps for a day.
      "Cache-Control": pictureMissed
        ? OG_CARD_SHORT_CACHE_CONTROL
        : challengeCardCacheControl(
            preview,
            new URL(context.request.url).searchParams.get("v"),
            OG_CARD_CACHE_CONTROL,
          ),
    },
  });
};
