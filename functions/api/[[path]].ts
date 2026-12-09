/**
 * Same-origin API bridge for the web app. Keeping `/v1/auth/refresh` on the
 * Pages origin makes its HttpOnly cookie first-party; the fixed upstream URL
 * prevents this function from becoming an open proxy.
 */
interface PagesEnv {
  EXPO_PUBLIC_API_URL?: string;
}

interface PagesContext {
  request: Request;
  env: PagesEnv;
}

export const onRequest = async ({ request, env }: PagesContext): Promise<Response> => {
  if (!env.EXPO_PUBLIC_API_URL) {
    return Response.json(
      { error: "api unavailable", code: "INTERNAL" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const incomingUrl = new URL(request.url);
  const requestOrigin = request.headers.get("Origin");
  if (requestOrigin) {
    let normalizedOrigin: string;
    try {
      normalizedOrigin = new URL(requestOrigin).origin;
    } catch {
      return Response.json(
        { error: "invalid origin", code: "FORBIDDEN" },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (normalizedOrigin !== incomingUrl.origin) {
      return Response.json(
        { error: "cross-origin proxy request", code: "FORBIDDEN" },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  const upstreamUrl = new URL(env.EXPO_PUBLIC_API_URL);
  const basePath = upstreamUrl.pathname.replace(/\/$/, "");
  const path = incomingUrl.pathname.replace(/^\/api(?=\/|$)/, "").replace(/^\/+/, "");
  // Assigning pathname (instead of resolving a URL-shaped user string) keeps
  // even `/api//example.com/...` pinned to the configured upstream origin.
  upstreamUrl.pathname = `${basePath}/${path}`;
  upstreamUrl.search = incomingUrl.search;
  upstreamUrl.hash = "";

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("content-length");
  // Tell the API who the caller is. The API sees this proxy's Cloudflare
  // address, not the browser's, and keys its per-IP rate limits on what it is
  // told here. `CF-Connecting-IP` is set by Cloudflare's edge; a value the
  // caller sent for our header is discarded.
  headers.delete("x-workshop-client-ip");
  const callerIp = request.headers.get("CF-Connecting-IP");
  if (callerIp) headers.set("x-workshop-client-ip", callerIp);
  // The proxy is same-origin only. Overwrite rather than trust a caller's
  // value so backend CORS and browser-cookie detection see the Pages origin.
  headers.set("origin", incomingUrl.origin);
  const method = request.method.toUpperCase();
  const upstream = await fetch(upstreamUrl, {
    method,
    headers,
    body: method === "GET" || method === "HEAD" ? undefined : request.body,
    redirect: "manual",
  });

  const responseHeaders = new Headers(upstream.headers);
  if (!keepsUpstreamCaching(method, path, request, upstream)) {
    responseHeaders.set("Cache-Control", "no-store");
  }
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
};

// Public, unauthenticated picture routes choose their own browser caching:
// `GET /v1/game-icons/:gameId`, `GET /v1/images/<kind>/<owner>/<file>`
// (immutable) and `GET /v1/users/:id/avatar` (ETag; immutable at the current
// `?v=`). Every other response, including this proxy's own errors, an image
// 404 and anything sent with a session, stays `no-store`. Keep this list the
// same in `functions/api/[[path]].ts` and `apps/highscore/functions/api/[[path]].ts`.
const PUBLIC_IMAGE_PATHS = [
  /^v1\/game-icons\/[^/]+$/,
  /^v1\/images\/[^/]+\/[^/]+\/[^/]+$/,
  /^v1\/users\/[^/]+\/avatar$/,
];

function keepsUpstreamCaching(
  method: string,
  path: string,
  request: Request,
  upstream: Response,
): boolean {
  return (
    (method === "GET" || method === "HEAD") &&
    PUBLIC_IMAGE_PATHS.some((pattern) => pattern.test(path)) &&
    !request.headers.has("authorization") &&
    (upstream.ok || upstream.status === 304) &&
    upstream.headers.has("cache-control") &&
    !upstream.headers.has("set-cookie")
  );
}
