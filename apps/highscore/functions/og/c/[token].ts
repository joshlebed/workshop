import {
  OG_CARD_SHORT_CACHE_CONTROL,
  type PagesEnv,
  passThroughChallengeCard,
} from "../../_lib/og.js";

interface PagesContext {
  env: PagesEnv;
  params: { token?: string | string[] };
  request: Request;
}

/** The pre-drawn card for a link that cannot be resolved (`public/`). */
const FALLBACK_CARD_PATH = "/og-challenge.png";

// The challenge link's preview picture. Nothing is drawn here: a Pages
// Function gets 10 ms of CPU and drawing a card takes hundreds, so the backend
// draws and stores it (`GET /v1/challenge-links/:token/card`) and this only
// passes the bytes on. No picture from the backend (unknown link, API down):
// the static card, held briefly.
export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  const tokenRaw = context.params.token;
  const captured = Array.isArray(tokenRaw) ? tokenRaw[0] : tokenRaw;
  if (!captured) return new Response("not found", { status: 404 });

  const token = captured.replace(/\.(png|webp|jpg|jpeg)$/i, "");
  const card = await passThroughChallengeCard(
    token,
    new URL(context.request.url).searchParams.get("v"),
    context.env.EXPO_PUBLIC_API_URL,
  );
  if (card) return card;

  const fallback = await context.env.ASSETS.fetch(
    new URL(FALLBACK_CARD_PATH, context.request.url).toString(),
  );
  return new Response(fallback.body, {
    status: fallback.ok ? 200 : 503,
    headers: { "Cache-Control": OG_CARD_SHORT_CACHE_CONTROL, "Content-Type": "image/png" },
  });
};
