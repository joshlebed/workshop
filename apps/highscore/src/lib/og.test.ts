import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildChallengeMetaTags,
  buildChallengeOgTitle,
  buildDefaultMetaTags,
  buildFriendMetaTags,
  buildGameShareMetaTags,
  buildMetaTagsRaw,
  CHALLENGE_OG_FALLBACK_TITLE,
  challengeCardImageUrl,
  HIGH_SCORE_OG_DESCRIPTION,
  HIGH_SCORE_OG_TITLE,
  OG_META_SELECTORS,
  serveTokenCard,
} from "../../functions/_lib/og.js";

describe("HighScore Open Graph helpers", () => {
  it("the default card the tags name is a real file in public/", () => {
    const file = new URL("../../public/og/default.png", import.meta.url);
    expect(readFileSync(file).subarray(1, 4).toString()).toBe("PNG");
  });

  it("keeps the default tags on the HighScore origin", () => {
    const tags = buildDefaultMetaTags("https://highscore.live");
    expect(tags).toContain(`content="${HIGH_SCORE_OG_TITLE}"`);
    expect(tags).toContain(`content="${HIGH_SCORE_OG_DESCRIPTION}"`);
    expect(tags).toContain('content="https://highscore.live/og/default.png"');
  });

  it("emits exactly one tag for every selector removed by route overrides", () => {
    const tags = buildMetaTagsRaw({
      title: "HighScore",
      description: "Daily games",
      url: "https://highscore.live/g/example",
      image: "https://highscore.live/og/g/example.png",
    });

    for (const selector of OG_META_SELECTORS) {
      const attribute = selector.match(/\[(.+?)="(.+?)"\]/);
      expect(attribute, `selector parses: ${selector}`).not.toBeNull();
      if (!attribute) continue;
      const [, name, value] = attribute;
      const matches = tags.match(new RegExp(`${name}="${value}"`, "g"));
      expect(matches, selector).toHaveLength(1);
    }
  });

  it("rebrands game-share tags and artwork", () => {
    const tags = buildGameShareMetaTags(
      { sharerName: "Alex" },
      {
        pageUrl: "https://highscore.live/g/example",
        imageUrl: "https://highscore.live/og/g/example.png",
      },
    );
    expect(tags).toContain('og:title" content="Play daily games on HighScore"');
    expect(tags).toContain("Alex is playing daily games on HighScore");
    expect(tags).not.toContain("Workshop.dev");
  });

  it("rebrands friend-invite tags", () => {
    const tags = buildFriendMetaTags(
      { inviterName: "Alex" },
      {
        pageUrl: "https://highscore.live/friends/accept/example",
        imageUrl: "https://highscore.live/og/friend/example.png",
      },
    );
    expect(tags).toContain("Alex invited you to HighScore");
    expect(tags).not.toContain("Workshop.dev");
  });

  it("with a score to beat: the link title carries the score", () => {
    const preview = {
      challengerName: "Robin O'Hara",
      gameTitle: "MapTap",
      scoreDisplay: "937",
      challengerId: "user-1",
      avatarVersion: "abc123",
      gameId: "game-1",
    };
    expect(buildChallengeOgTitle(preview)).toBe("Robin scored 937 in MapTap. Can you beat it?");
    expect(buildChallengeOgTitle({ ...preview, challengerName: null })).toBe(
      "A friend scored 937 in MapTap. Can you beat it?",
    );
    const tags = buildChallengeMetaTags(preview, {
      pageUrl: "https://highscore.live/c/AbCd1234",
      imageUrl: "https://highscore.live/og/c/AbCd1234.png",
    });
    expect(tags).toContain('content="Robin scored 937 in MapTap. Can you beat it?"');
    expect(tags).toContain('content="Play today&#39;s MapTap on HighScore."');
    expect(tags).not.toContain("to beat");
    expect(tags).toContain('content="https://highscore.live/og/c/AbCd1234.png"');
    for (const selector of OG_META_SELECTORS) {
      const attr = selector.match(/\[(\w+)="([^"]+)"\]/);
      expect(attr).not.toBeNull();
      const needle = `${attr?.[1]}="${attr?.[2]}"`;
      expect(tags.split(needle).length - 1).toBe(1);
    }
  });

  it("without a score: the link title says who wants to play what", () => {
    const preview = { challengerName: "Dee O'Neil", gameTitle: "Bo's Puzzle", scoreDisplay: null };
    expect(buildChallengeOgTitle(preview)).toBe("Dee wants to play Bo's Puzzle");
    expect(buildChallengeOgTitle({ ...preview, challengerName: null })).toBe(
      "A friend wants to play Bo's Puzzle",
    );
  });

  it("never repeats the sender's message in the link title under the card", () => {
    // The sender's message and the title are read as one stack around the card.
    const messages = ["Play MapTap with me", "See if you can beat my MapTap score"];
    const scored = { challengerName: "Robin O'Hara", gameTitle: "MapTap", scoreDisplay: "937" };
    expect(messages).not.toContain(buildChallengeOgTitle(scored));
    expect(messages).not.toContain(buildChallengeOgTitle({ ...scored, scoreDisplay: null }));
  });

  it("an unresolved link gets the generic challenge title, never the brand default", () => {
    const tags = buildChallengeMetaTags(null, {
      pageUrl: "https://highscore.live/c/x",
      imageUrl: "https://highscore.live/og/c/x.png",
    });
    expect(tags).toContain(`content="${CHALLENGE_OG_FALLBACK_TITLE}"`);
    expect(tags).not.toContain(`og:title" content="${HIGH_SCORE_OG_TITLE}"`);
  });

  it("names a versioned image so a newer card is a new cache entry", () => {
    const played = {
      challengerName: "Ava",
      gameTitle: "MapTap",
      scoreDisplay: "937",
      cardVersion: "abc123",
    };
    expect(challengeCardImageUrl("https://highscore.live", "tok", played)).toBe(
      "https://highscore.live/og/c/tok.png?v=abc123",
    );
    const fresh = { ...played, scoreDisplay: null, cardVersion: "def456" };
    expect(challengeCardImageUrl("https://highscore.live", "tok", fresh)).not.toBe(
      challengeCardImageUrl("https://highscore.live", "tok", played),
    );
    expect(challengeCardImageUrl("https://highscore.live", "tok", null)).toBe(
      "https://highscore.live/og/c/tok.png",
    );
  });

  describe("the challenge picture is passed through, never drawn here", () => {
    const PNG = new Uint8Array(200);
    PNG.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const LONG = "public, max-age=86400, s-maxage=86400";

    function upstream(response: Response) {
      const calls: string[] = [];
      vi.stubGlobal("fetch", async (url: string) => {
        calls.push(url);
        return response;
      });
      return calls;
    }
    afterEach(() => vi.unstubAllGlobals());

    const STATIC = new Uint8Array([1, 2, 3]);
    const requested: string[] = [];
    function context(token: string, api: { url?: string } = { url: "https://api.test/" }) {
      requested.length = 0;
      return {
        env: {
          EXPO_PUBLIC_API_URL: api.url,
          ASSETS: {
            fetch: async (request: Request | string) => {
              requested.push(String(request));
              return new Response(STATIC);
            },
          },
        },
        params: { token },
        request: new Request(`https://highscore.live/og/g/${token}`),
      };
    }
    const playCard = (token: string) => `/v1/game-share/${token}/card`;
    async function bytes(response: Response) {
      return new Uint8Array(await response.arrayBuffer());
    }

    it("a whole PNG goes out with the backend's cache header", async () => {
      const calls = upstream(
        new Response(PNG, { headers: { "Cache-Control": LONG, "Content-Type": "image/png" } }),
      );
      const card = await serveTokenCard(context("tok/en.png"), playCard);
      expect(calls).toEqual(["https://api.test/v1/game-share/tok%2Fen/card"]);
      expect(card.status).toBe(200);
      expect(card.headers.get("Cache-Control")).toBe(LONG);
      expect(card.headers.get("Content-Type")).toBe("image/png");
      expect(await bytes(card)).toEqual(PNG);
      expect(requested).toEqual([]);
    });

    it("an empty, cut-off or non-PNG answer is replaced by the static card, held briefly", async () => {
      // The fault this replaces: "200 image/png" with nothing in it, kept for a day.
      const bad: Array<() => void> = [
        () => upstream(new Response(new Uint8Array(0), { headers: { "Cache-Control": LONG } })),
        () => upstream(new Response(PNG.slice(0, 20))),
        () => upstream(new Response("error code: 1102".padEnd(200, " "))),
        () => upstream(new Response(PNG, { status: 404 })),
        () =>
          vi.stubGlobal("fetch", async () => {
            throw new Error("network");
          }),
      ];
      for (const stub of bad) {
        stub();
        const card = await serveTokenCard(context("tok.png"), playCard);
        expect(card.status).toBe(200);
        expect(card.headers.get("Cache-Control")).toBe("public, max-age=300, s-maxage=300");
        expect(await bytes(card)).toEqual(STATIC);
        expect(requested).toEqual(["https://highscore.live/og/default.png"]);
      }
    });

    it("no API configured: the named static card", async () => {
      const calls = upstream(new Response(PNG));
      const card = await serveTokenCard(context("tok.png", {}), playCard, "/og-challenge.png");
      expect(calls).toEqual([]);
      expect(await bytes(card)).toEqual(STATIC);
      expect(requested).toEqual(["https://highscore.live/og-challenge.png"]);
    });
  });
});
