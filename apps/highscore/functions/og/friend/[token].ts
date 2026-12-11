import { type PagesEnv, serveTokenCard } from "../../_lib/og.js";

interface PagesContext {
  env: PagesEnv;
  params: { token?: string | string[] };
  request: Request;
}

// The friend invite's preview picture ("Josh wants to be friends"): the
// backend's card (`GET /v1/friends/requests/:token/card`), or HighScore's own
// card for an invite that cannot be resolved.
export const onRequestGet = (context: PagesContext): Promise<Response> =>
  serveTokenCard(context, (token) => `/v1/friends/requests/${token}/card`);
