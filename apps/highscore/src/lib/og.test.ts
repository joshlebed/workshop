import { describe, expect, it } from "vitest";
import {
  buildChallengeMetaTags,
  buildChallengeOgImageHtml,
  buildChallengeOgTitle,
  buildChallengeThumbnail,
  buildDefaultMetaTags,
  buildDefaultOgImageHtml,
  buildFriendMetaTags,
  buildFriendOgImageHtml,
  buildGameShareMetaTags,
  buildGameShareOgImageHtml,
  buildGameShareThumbnailTitle,
  buildMetaTagsRaw,
  CHALLENGE_OG_FALLBACK_TITLE,
  challengeCardCacheControl,
  challengeCardImageUrl,
  challengeCardPictureUrls,
  HIGH_SCORE_OG_DESCRIPTION,
  HIGH_SCORE_OG_TITLE,
  OG_CARD_SHORT_CACHE_CONTROL,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  OG_META_SELECTORS,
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

  it("with a score to beat: the same picture card, and the link title carries the score", () => {
    const preview = {
      challengerName: "Robin O'Hara",
      gameTitle: "MapTap",
      scoreDisplay: "937",
      challengerId: "user-1",
      avatarVersion: "abc123",
      gameId: "game-1",
    };
    expect(buildChallengeThumbnail(preview)).toBeNull();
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
    // A scored link fetches the same two pictures as one without a score.
    expect(challengeCardPictureUrls(preview, "https://api.test")).toEqual({
      avatar: "https://api.test/v1/users/user-1/avatar?v=abc123",
      gameIcon: "https://api.test/v1/game-icons/game-1",
    });
    const pictures = {
      avatar: "data:image/jpeg;base64,AAAA",
      gameIcon: "data:image/png;base64,BBBB",
    };
    const image = buildChallengeOgImageHtml(preview, ASSETS, pictures);
    expect(image).toContain(`data-card-picture="avatar" src="${pictures.avatar}"`);
    expect(image).toContain(`data-card-picture="game" src="${pictures.gameIcon}"`);
    expect(image).not.toContain("937");
    expect(image).not.toContain("Robin");
  });

  it("without a score: a picture card with no words, named by the link title", () => {
    const preview = {
      challengerName: "Dee O'Neil",
      gameTitle: "Bo's Puzzle",
      scoreDisplay: null,
      challengerId: "user-1",
      avatarVersion: "abc123",
      gameId: "game-1",
    };
    expect(buildChallengeThumbnail(preview)).toBeNull();
    expect(buildChallengeOgTitle(preview)).toBe("Dee wants to play Bo's Puzzle");
    expect(buildChallengeOgTitle({ ...preview, challengerName: null })).toBe(
      "A friend wants to play Bo's Puzzle",
    );

    // Both pictures come from our own API; the game icon is the cached copy.
    expect(challengeCardPictureUrls(preview, "https://api.test/")).toEqual({
      avatar: "https://api.test/v1/users/user-1/avatar?v=abc123",
      gameIcon: "https://api.test/v1/game-icons/game-1",
    });
    expect(
      challengeCardPictureUrls({ ...preview, avatarVersion: null }, "https://api.test")?.avatar,
    ).toBeNull();
    // The text card (an unresolved link) fetches no pictures.
    expect(challengeCardPictureUrls(null, "https://api.test")).toBeNull();

    const pictures = {
      avatar: "data:image/jpeg;base64,AAAA",
      gameIcon: "data:image/png;base64,BBBB",
    };
    const card = buildChallengeOgImageHtml(preview, ASSETS, pictures);
    expect(card).toContain(`data-card-picture="avatar" src="${pictures.avatar}"`);
    expect(card).toContain(`data-card-picture="game" src="${pictures.gameIcon}"`);
    expect(card).not.toContain("Bo's Puzzle");
    expect(card).not.toContain("Dee");

    // No photo: their initial. No game icon: the HighScore icon in its place.
    const bare = buildChallengeOgImageHtml(preview, ASSETS, { avatar: null, gameIcon: null });
    expect(bare).toContain('data-card-picture="initial"');
    expect(bare).toContain(">D</div>");
    expect(bare).toContain('data-card-picture="brand"');
    expect(bare.match(/data-brand-icon/g)).toHaveLength(1);
  });

  it("never repeats the sender's message in the link title under the card", () => {
    // The sender's message and the title are read as one stack around the card.
    const messages = ["Play MapTap with me", "See if you can beat my MapTap score"];
    const scored = { challengerName: "Robin O'Hara", gameTitle: "MapTap", scoreDisplay: "937" };
    expect(messages).not.toContain(buildChallengeOgTitle(scored));
    expect(messages).not.toContain(buildChallengeOgTitle({ ...scored, scoreDisplay: null }));
  });

  it("falls back to a generic challenge card, never the brand default", () => {
    expect(buildChallengeThumbnail(null)).toEqual({
      title: CHALLENGE_OG_FALLBACK_TITLE,
      subtitle: HIGH_SCORE_OG_DESCRIPTION,
    });
    const tags = buildChallengeMetaTags(null, {
      pageUrl: "https://highscore.live/c/x",
      imageUrl: "https://highscore.live/og/c/x.png",
    });
    expect(tags).toContain(`content="${CHALLENGE_OG_FALLBACK_TITLE}"`);
    expect(tags).not.toContain(`og:title" content="${HIGH_SCORE_OG_TITLE}"`);
  });

  it("names a versioned image so a newer card is a new cache entry; fallbacks are never held long", () => {
    const LONG = "public, max-age=86400";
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
    expect(challengeCardCacheControl(played, "abc123", LONG)).toBe(LONG);
    // Fallback card (API failed or rate limited), a stale or missing version: short.
    expect(challengeCardCacheControl(null, "abc123", LONG)).toBe(OG_CARD_SHORT_CACHE_CONTROL);
    expect(challengeCardCacheControl(played, "old", LONG)).toBe(OG_CARD_SHORT_CACHE_CONTROL);
    expect(challengeCardCacheControl(played, null, LONG)).toBe(OG_CARD_SHORT_CACHE_CONTROL);
    expect(challengeCardCacheControl({ ...played, cardVersion: null }, null, LONG)).toBe(
      OG_CARD_SHORT_CACHE_CONTROL,
    );
  });
});
