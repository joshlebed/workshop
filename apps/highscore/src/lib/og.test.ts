import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildChallengeMetaTags,
  buildChallengeOgTitle,
  buildDefaultMetaTags,
  buildDefaultOgImageHtml,
  buildFriendMetaTags,
  buildFriendOgImageHtml,
  buildGameShareMetaTags,
  buildGameShareOgImageHtml,
  buildGameShareThumbnailTitle,
  buildMetaTagsRaw,
  CHALLENGE_OG_FALLBACK_TITLE,
  challengeCardImageUrl,
  HIGH_SCORE_OG_DESCRIPTION,
  HIGH_SCORE_OG_TITLE,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  OG_META_SELECTORS,
  passThroughChallengeCard,
} from "../../functions/_lib/og.js";

const ASSETS = {
  iconUrl: "https://highscore.live/icon-source.png",
  backgroundUrl: "https://highscore.live/og-bg.png",
};

describe("HighScore Open Graph helpers", () => {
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
    const image = buildGameShareOgImageHtml({ sharerName: "Alex" }, ASSETS);
    expect(tags).toContain('og:title" content="Play daily games on HighScore"');
    expect(tags).toContain("Alex is playing daily games on HighScore");
    expect(tags).not.toContain("Workshop.dev");
    expect(image).toContain("Play games with Alex");
    expect(image).toContain(`width: ${OG_IMAGE_WIDTH}px`);
    expect(image).toContain(`height: ${OG_IMAGE_HEIGHT}px`);
  });

  it("renders the play-link card as app icon + one first-name line, no subtitle", () => {
    const image = buildGameShareOgImageHtml({ sharerName: "Josh Lebedinsky" }, ASSETS);
    expect(image).toContain('data-brand-icon="highscore"');
    expect(image).not.toContain("🎮");
    expect(image).toContain(">Play games with Josh<");
    expect(image).not.toContain("Lebedinsky");
    expect(image).toContain('src="https://highscore.live/og-bg.png"');
    // Exactly one text line: no subtitle row.
    expect(image).not.toContain("font-size: 40px");
    expect(image).not.toContain("Join me");

    const anonymous = buildGameShareOgImageHtml(null, ASSETS);
    expect(anonymous).toContain(">Play daily games on HighScore<");
    expect(anonymous).not.toContain("font-size: 40px");
    expect(buildGameShareThumbnailTitle({ sharerName: "  " })).toBe(
      "Play daily games on HighScore",
    );
    expect(buildGameShareThumbnailTitle({ sharerName: "Bartholomew-Christopherson Q" })).toBe(
      "Play games with Bartholomew-Christo…",
    );
  });

  it("rebrands friend-invite tags and artwork", () => {
    const tags = buildFriendMetaTags(
      { inviterName: "Alex" },
      {
        pageUrl: "https://highscore.live/friends/accept/example",
        imageUrl: "https://highscore.live/og/friend/example.png",
      },
    );
    const image = buildFriendOgImageHtml({ inviterName: "Alex" }, ASSETS);
    expect(tags).toContain("Alex invited you to HighScore");
    expect(tags).not.toContain("Workshop.dev");
    expect(image).toContain(">Alex wants to be friends<");
    expect(image).toContain('data-brand-icon="highscore"');
  });

  it("renders a branded default PNG surface", () => {
    const image = buildDefaultOgImageHtml(ASSETS);
    expect(image).toContain(HIGH_SCORE_OG_TITLE);
    expect(image).toContain(HIGH_SCORE_OG_DESCRIPTION);
    expect(image).toContain('data-brand-icon="highscore"');
    expect(image).toContain(`src="${ASSETS.iconUrl}"`);
    // One icon, one wordmark — no duplicated brand row under the subtitle.
    expect(image.match(/data-brand-icon/g)).toHaveLength(1);
    expect(image).not.toContain("<span>HighScore</span>");
    expect(image).not.toContain("data-score-grid");
    expect(image).toContain("#0F0D14");
    expect(image).toContain('data-og-background src="https://highscore.live/og-bg.png"');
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
    expect(tags).toContain("937 to beat. Play today&#39;s MapTap on HighScore.");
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

    it("a whole PNG goes out with the backend's cache header", async () => {
      const calls = upstream(
        new Response(PNG, { headers: { "Cache-Control": LONG, "Content-Type": "image/png" } }),
      );
      const card = await passThroughChallengeCard("tok/en", "abc123", "https://api.test/");
      expect(calls).toEqual(["https://api.test/v1/challenge-links/tok%2Fen/card?v=abc123"]);
      expect(card?.headers.get("Cache-Control")).toBe(LONG);
      expect(card?.headers.get("Content-Type")).toBe("image/png");
      expect(new Uint8Array((await card?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(PNG);
    });

    it("an empty, cut-off or non-PNG answer is no picture at all", async () => {
      // The fault this replaces: "200 image/png" with nothing in it, kept for a day.
      upstream(new Response(new Uint8Array(0), { headers: { "Cache-Control": LONG } }));
      expect(await passThroughChallengeCard("tok", "v", "https://api.test")).toBeNull();
      upstream(new Response(PNG.slice(0, 20)));
      expect(await passThroughChallengeCard("tok", "v", "https://api.test")).toBeNull();
      upstream(new Response("error code: 1102".padEnd(200, " ")));
      expect(await passThroughChallengeCard("tok", "v", "https://api.test")).toBeNull();
      upstream(new Response(PNG, { status: 404 }));
      expect(await passThroughChallengeCard("tok", null, "https://api.test")).toBeNull();
      vi.stubGlobal("fetch", async () => {
        throw new Error("network");
      });
      expect(await passThroughChallengeCard("tok", null, "https://api.test")).toBeNull();
      expect(await passThroughChallengeCard("tok", null, undefined)).toBeNull();
    });
  });
});
