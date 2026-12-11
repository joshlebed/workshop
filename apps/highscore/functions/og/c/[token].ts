import { type PagesEnv, serveTokenCard } from "../../_lib/og.js";

interface PagesContext {
  env: PagesEnv;
  params: { token?: string | string[] };
  request: Request;
}

// The challenge link's preview picture: the backend's card
// (`GET /v1/challenge-links/:token/card`), or the pre-drawn challenge card for
// a link that cannot be resolved. `?v=` is the `cardVersion` the page named;
// the backend keeps only a card asked for under its current version for a day.
export const onRequestGet = (context: PagesContext): Promise<Response> => {
  const version = new URL(context.request.url).searchParams.get("v");
  const query = version ? `?v=${encodeURIComponent(version)}` : "";
  return serveTokenCard(
    context,
    (token) => `/v1/challenge-links/${token}/card${query}`,
    "/og-challenge.png",
  );
};
