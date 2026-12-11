import { loadOgFonts, OG_CARD_CACHE_CONTROL } from "../../_lib/fonts.js";
import {
  buildGameShareOgImageHtml,
  fetchGameSharePreview,
  ogAssetsFor,
  type PagesEnv,
} from "../../_lib/og.js";
import { renderOgPng } from "../../_lib/render.js";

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
    fetchGameSharePreview(token, context.env),
    loadOgFonts(context.env, context.request.url),
  ]);
  const html = buildGameShareOgImageHtml(preview, ogAssetsFor(context.request.url));

  return renderOgPng(html, fonts, OG_CARD_CACHE_CONTROL);
};
