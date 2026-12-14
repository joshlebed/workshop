// Route-level tests for the repo-root Cloudflare Pages Functions: the
// slug-addressed share page and its PNG, the `/list/:id` middleware, the
// HighScore play-link redirects, and every preview fetcher's contract that a
// bad API answer degrades to "no preview" instead of breaking the link.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildOgImageHtml,
  fetchFriendInvitePreview,
  fetchGameSharePreview,
  fetchInvitePreview,
  fetchListPreview,
  fetchListPreviewBySlug,
  OG_META_SELECTORS,
  type PagesEnv,
} from "../../functions/_lib/og.js";
import {
  API_URL,
  assetsServing,
  INDEX_HTML,
  installHtmlRewriter,
  jsonResponse,
  metaValues,
  passThrough,
  stubFetch,
  titleOf,
} from "./pagesHarness.js";

const imageResponses = vi.hoisted(() => [] as Array<{ html: string; options: unknown }>);
vi.mock("workers-og", () => ({
  loadGoogleFont: vi.fn(async () => new ArrayBuffer(8)),
  ImageResponse: class {
    constructor(html: string, options: unknown) {
      imageResponses.push({ html, options });
    }
  },
}));

const { onRequestGet: slugPage } = await import("../../functions/l/[slug].js");
const { onRequestGet: slugImage } = await import("../../functions/og/l/[slug].js");
const { onRequest: listMiddleware } = await import("../../functions/list/_middleware.js");
const { onRequestGet: playLink } = await import("../../functions/g/[token].js");
const { onRequestGet: playImage } = await import("../../functions/og/g/[token].js");
const { onRequestGet: invitePage } = await import("../../functions/invite/[token].js");
const { onRequestGet: friendPage } = await import("../../functions/friends/accept/[token].js");

/** `<title>` for `preview` as a browser receives it: text-escaped exactly once. */
const ESCAPED_ONCE_TITLE = `🍦 &lt;Ben &amp; Jerry's&gt; "picks" · Workshop.dev`;

const preview = {
  name: `<Ben & Jerry's> "picks"`,
  emoji: "🍦",
  color: "ocean",
  description: null,
  itemKind: "movie",
  modules: [],
  itemCount: 3,
  memberCount: 2,
  ownerName: "Alex",
  shareVisibility: "view",
  shareSlug: "ab12cd34",
} as const;

const LIST_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

function env(assets = assetsServing()): PagesEnv & { ASSETS: ReturnType<typeof assetsServing> } {
  return { EXPO_PUBLIC_API_URL: `${API_URL}/`, ASSETS: assets };
}

beforeEach(() => {
  installHtmlRewriter();
  imageResponses.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /l/:slug", () => {
  it("swaps every default OG tag for one per-list tag and retitles the page", async () => {
    const fetchMock = stubFetch(jsonResponse({ preview }));
    const ctx = env();
    const next = passThrough();

    const res = await slugPage({
      request: new Request("https://workshop-a2v.pages.dev/l/ab12cd34?utm=x"),
      env: ctx,
      params: { slug: "ab12cd34" },
      next,
    });
    const html = await res.text();

    expect(next).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `${API_URL}/v1/lists/by-slug/ab12cd34/preview`,
    );
    expect(ctx.ASSETS.calls).toEqual(["https://workshop-a2v.pages.dev/index.html"]);

    // One tag per property — the default from index.html is gone.
    for (const selector of OG_META_SELECTORS) {
      const key = /"([^"]+)"/.exec(selector)?.[1] ?? "";
      expect(metaValues(html, key), key).toHaveLength(1);
    }
    expect(metaValues(html, "og:url")).toEqual(["https://workshop-a2v.pages.dev/l/ab12cd34"]);
    expect(metaValues(html, "og:image")).toEqual([
      "https://workshop-a2v.pages.dev/og/l/ab12cd34.png",
    ]);
    expect(metaValues(html, "og:title")[0]).toContain(
      "&lt;Ben &amp; Jerry&#39;s&gt; &quot;picks&quot;",
    );
    // HTMLRewriter escapes title text itself; it must not arrive pre-escaped.
    expect(titleOf(html)).toBe(ESCAPED_ONCE_TITLE);
  });

  it("encodes the slug in the API call, the page URL and the image URL", async () => {
    const fetchMock = stubFetch(jsonResponse({ preview }));
    const res = await slugPage({
      request: new Request("https://workshop-a2v.pages.dev/l/a%20b%2Fc"),
      env: env(),
      params: { slug: ["a b/c", "ignored"] },
      next: passThrough(),
    });
    const html = await res.text();

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `${API_URL}/v1/lists/by-slug/a%20b%2Fc/preview`,
    );
    expect(metaValues(html, "og:url")).toEqual(["https://workshop-a2v.pages.dev/l/a%20b%2Fc"]);
    expect(metaValues(html, "og:image")).toEqual([
      "https://workshop-a2v.pages.dev/og/l/a%20b%2Fc.png",
    ]);
  });

  it("passes through without calling the API when there is no slug", async () => {
    const fetchMock = stubFetch();
    const next = passThrough();
    await slugPage({
      request: new Request("https://workshop-a2v.pages.dev/l/"),
      env: env(),
      params: {},
      next,
    });
    expect(next).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a 404", () => new Response("not found", { status: 404 })],
    ["a 500", () => jsonResponse({ preview }, 500)],
    ["a non-JSON body", () => new Response("<html>gateway</html>", { status: 200 })],
    ["a body without a preview", () => jsonResponse({})],
    ["a preview missing its name", () => jsonResponse({ preview: { emoji: "🍦" } })],
    ["a network error", () => new TypeError("fetch failed")],
  ])("falls back to the plain SPA page on %s from the preview API", async (_, answer) => {
    stubFetch(answer());
    const ctx = env();
    const next = passThrough();
    const res = await slugPage({
      request: new Request("https://workshop-a2v.pages.dev/l/ab12cd34"),
      env: ctx,
      params: { slug: "ab12cd34" },
      next,
    });
    expect(next).toHaveBeenCalledTimes(1);
    expect(await res.text()).toBe("<!doctype html><title>spa</title>");
    expect(ctx.ASSETS.calls).toEqual([]);
  });

  it("falls back to the plain SPA page when the index.html asset fails", async () => {
    stubFetch(jsonResponse({ preview }));
    const next = passThrough();
    await slugPage({
      request: new Request("https://workshop-a2v.pages.dev/l/ab12cd34"),
      env: env(assetsServing(503)),
      params: { slug: "ab12cd34" },
      next,
    });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("never calls the API when no API URL is configured", async () => {
    const fetchMock = stubFetch();
    const next = passThrough();
    await slugPage({
      request: new Request("https://workshop-a2v.pages.dev/l/ab12cd34"),
      env: { ASSETS: assetsServing() },
      params: { slug: "ab12cd34" },
      next,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe("GET /og/l/:slug.png", () => {
  it("strips the image extension before asking for the preview", async () => {
    const fetchMock = stubFetch(jsonResponse({ preview }));
    await slugImage({
      request: new Request("https://workshop-a2v.pages.dev/og/l/ab12cd34.png"),
      env: env(),
      params: { slug: "ab12cd34.PNG" },
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `${API_URL}/v1/lists/by-slug/ab12cd34/preview`,
    );
    expect(imageResponses).toHaveLength(1);
    expect(imageResponses[0]?.html).toBe(
      buildOgImageHtml({ ...preview, modules: [], description: null }),
    );
    expect(imageResponses[0]?.options).toMatchObject({ width: 1200, height: 630, format: "png" });
  });

  it("still renders the brand card when the preview API answers badly", async () => {
    stubFetch(new Response("boom", { status: 502 }));
    await slugImage({
      request: new Request("https://workshop-a2v.pages.dev/og/l/gone.png"),
      env: env(),
      params: { slug: "gone.png" },
    });
    expect(imageResponses[0]?.html).toBe(buildOgImageHtml(null));
  });

  it("404s without a slug", async () => {
    const res = await slugImage({
      request: new Request("https://workshop-a2v.pages.dev/og/l/"),
      env: env(),
      params: {},
    });
    expect(res).toBeInstanceOf(Response);
    expect((res as Response).status).toBe(404);
  });
});

describe("/list/:id middleware", () => {
  const request = (path: string) => new Request(`https://workshop-a2v.pages.dev${path}`);
  const spa = () => passThrough(INDEX_HTML);

  it("renders the rich card when the list is shared", async () => {
    stubFetch(jsonResponse({ preview: { ...preview, shareVisibility: "join" } }));
    const res = await listMiddleware({
      request: request(`/list/${LIST_ID.toUpperCase()}/item/1`),
      env: env(),
      next: spa(),
    });
    const html = await res.text();
    expect(metaValues(html, "og:image")).toEqual([
      `https://workshop-a2v.pages.dev/og/list/${LIST_ID}.png`,
    ]);
    expect(metaValues(html, "og:url")).toEqual([
      `https://workshop-a2v.pages.dev/list/${LIST_ID.toUpperCase()}/item/1`,
    ]);
  });

  it.each([
    ["sharing is off", () => jsonResponse({ preview: { ...preview, shareVisibility: "off" } })],
    ["the API 500s", () => new Response("", { status: 500 })],
    ["the API is unreachable", () => new TypeError("fetch failed")],
  ])("falls back to the locked card when %s", async (_, answer) => {
    stubFetch(answer());
    const res = await listMiddleware({
      request: request(`/list/${LIST_ID}`),
      env: env(),
      next: spa(),
    });
    const html = await res.text();
    expect(metaValues(html, "og:image")).toEqual([
      "https://workshop-a2v.pages.dev/og/locked-list.png",
    ]);
    expect(html).not.toContain(preview.emoji);
    expect(metaValues(html, "og:title")).toHaveLength(1);
  });

  it("does not call the API for a path without a list UUID", async () => {
    const fetchMock = stubFetch();
    const res = await listMiddleware({
      request: request("/list/not-a-uuid"),
      env: env(),
      next: spa(),
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(metaValues(await res.text(), "og:image")).toEqual([
      "https://workshop-a2v.pages.dev/og/locked-list.png",
    ]);
  });

  it("leaves non-HTML responses untouched", async () => {
    const fetchMock = stubFetch();
    const asset = new Response("{}", { headers: { "content-type": "application/json" } });
    const res = await listMiddleware({
      request: request(`/list/${LIST_ID}/data.json`),
      env: env(),
      next: async () => asset,
    });
    expect(res).toBe(asset);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("page titles are escaped exactly once", () => {
  it("on the legacy invite page", async () => {
    stubFetch(jsonResponse({ preview }));
    const res = await invitePage({
      request: new Request("https://workshop-a2v.pages.dev/invite/tok"),
      env: env(),
      params: { token: "tok" },
      next: passThrough(),
    });
    expect(titleOf(await res.text())).toBe(ESCAPED_ONCE_TITLE);
  });

  it("on the /list/:id rich card", async () => {
    stubFetch(jsonResponse({ preview }));
    const res = await listMiddleware({
      request: new Request(`https://workshop-a2v.pages.dev/list/${LIST_ID}`),
      env: env(),
      next: passThrough(INDEX_HTML),
    });
    expect(titleOf(await res.text())).toBe(ESCAPED_ONCE_TITLE);
  });

  it("on the friend invite page, and it keeps the generic card on a bad answer", async () => {
    stubFetch(
      jsonResponse({ inviter: { displayName: "Sam <& Co>" } }),
      new Response("", { status: 500 }),
    );
    const request = new Request("https://workshop-a2v.pages.dev/friends/accept/tok");
    const named = await friendPage({
      request,
      env: env(),
      params: { token: "tok" },
      next: passThrough(),
    });
    expect(titleOf(await named.text())).toBe("Sam &lt;&amp; Co&gt; on Workshop.dev");

    const generic = await friendPage({
      request,
      env: env(),
      params: { token: "tok" },
      next: passThrough(),
    });
    const html = await generic.text();
    expect(titleOf(html)).toBe("Add a friend · Workshop.dev");
    expect(metaValues(html, "og:image")).toEqual([
      "https://workshop-a2v.pages.dev/og/friend/tok.png",
    ]);
  });
});

describe("play-link redirects to HighScore", () => {
  const request = new Request("https://workshop-a2v.pages.dev/g/x");

  it("301s /g/:token to the same path on highscore.live", async () => {
    const res = await playLink({ request, params: { token: "Ab_12-x" }, next: passThrough() });
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://highscore.live/g/Ab_12-x");
  });

  it("encodes the token and takes the first catch-all segment", async () => {
    const res = await playLink({
      request,
      params: { token: ["a/b?c", "rest"] },
      next: passThrough(),
    });
    expect(res.headers.get("location")).toBe("https://highscore.live/g/a%2Fb%3Fc");
  });

  it("passes through without a token", async () => {
    const next = passThrough();
    await playLink({ request, params: {}, next });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("301s /og/g/:token.png to HighScore's card with one .png suffix", async () => {
    for (const token of ["Ab12.png", "Ab12"]) {
      const res = await playImage({ params: { token }, next: passThrough() });
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toBe("https://highscore.live/og/g/Ab12.png");
    }
  });

  it("passes the card through without a token", async () => {
    const next = passThrough();
    await playImage({ params: { token: [] }, next });
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe("preview fetchers treat a bad API answer as no preview", () => {
  const fetchers = [
    ["fetchListPreviewBySlug", fetchListPreviewBySlug, "/v1/lists/by-slug/t%2F1/preview"],
    ["fetchListPreview", fetchListPreview, "/v1/lists/t%2F1/preview"],
    ["fetchInvitePreview", fetchInvitePreview, "/v1/invites/t%2F1/preview"],
    ["fetchFriendInvitePreview", fetchFriendInvitePreview, "/v1/friends/requests/t%2F1"],
    ["fetchGameSharePreview", fetchGameSharePreview, "/v1/game-share/t%2F1"],
  ] as const;

  const badAnswers = [
    ["a 404", () => new Response("", { status: 404 })],
    ["a 503", () => new Response("", { status: 503 })],
    ["a non-JSON 200", () => new Response("not json", { status: 200 })],
    ["a JSON null", () => jsonResponse(null)],
    ["a network error", () => new TypeError("fetch failed")],
  ] as const;

  for (const [name, fetcher, path] of fetchers) {
    describe(name, () => {
      it("calls the trailing-slash-trimmed API with the token encoded", async () => {
        const fetchMock = stubFetch(jsonResponse({}));
        await fetcher("t/1", env());
        expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`${API_URL}${path}`);
        expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ Accept: "application/json" });
      });

      it("returns null without fetching when no API URL is configured", async () => {
        const fetchMock = stubFetch();
        await expect(fetcher("t/1", { ASSETS: assetsServing() })).resolves.toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
      });

      for (const [label, answer] of badAnswers) {
        it(`returns null on ${label}`, async () => {
          stubFetch(answer());
          await expect(fetcher("t/1", env())).resolves.toBeNull();
        });
      }
    });
  }

  it("fills defaults for a list preview from an older API", async () => {
    stubFetch(jsonResponse({ preview: { name: "Old", emoji: "📦" } }));
    await expect(fetchListPreviewBySlug("old", env())).resolves.toEqual({
      name: "Old",
      emoji: "📦",
      color: "slate",
      description: null,
      itemKind: null,
      modules: [],
      itemCount: 0,
      memberCount: 0,
      ownerName: null,
      shareVisibility: "join",
      shareSlug: "",
    });
  });
});
