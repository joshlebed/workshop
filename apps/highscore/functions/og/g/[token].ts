import { type PagesEnv, serveTokenCard } from "../../_lib/og.js";

interface PagesContext {
  env: PagesEnv;
  params: { token?: string | string[] };
  request: Request;
}

// The play link's preview picture ("Play games with Josh"): the backend's card
// (`GET /v1/game-share/:token/card`), or HighScore's own card for a link that
// cannot be resolved.
export const onRequestGet = (context: PagesContext): Promise<Response> =>
  serveTokenCard(context, (token) => `/v1/game-share/${token}/card`);
