import { describe, expect, it } from "vitest";
import {
  CATALOG_GAME_DEFINITIONS,
  catalogDeclineReason,
  DECLINED_CATALOG_GAMES,
  GAME_CATEGORIES,
  GAME_REGISTRY,
  gameCategoryFor,
  gameCategoryForKey,
  gameCategoryLabel,
  gameDefinitionForKey,
  identifyGame,
  identifyGameByUrl,
  isOfficiallyListed,
  isResultlessShare,
  matchShareText,
  OFFICIAL_CATALOG_EXTRAS,
  UNLISTED_GAME_CATEGORIES,
} from "./gameRegistry.js";
import { normalizeGameUrl } from "./games.js";
import { parseScoreWithSpec } from "./scoreParsing.js";

/** Parse a share with a registry game's spec (test sugar). */
function parse(key: string, raw: string): number | null {
  const def = gameDefinitionForKey(key);
  if (!def?.spec) throw new Error(`no spec for ${key}`);
  return parseScoreWithSpec(def.spec, raw);
}

describe("registry shape", () => {
  it("every canonicalUrl normalizes to a usable dedup key", () => {
    for (const def of GAME_REGISTRY) {
      expect(normalizeGameUrl(def.canonicalUrl), def.key).toBeTruthy();
    }
  });

  it("keys are unique", () => {
    const keys = GAME_REGISTRY.map((g) => g.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("wordle stays last so Worldle/Tradle never fall through to it", () => {
    expect(GAME_REGISTRY[GAME_REGISTRY.length - 1]?.key).toBe("wordle");
  });

  it("every game sits in a declared category, and unknown games fall into `other`", () => {
    const keys = new Set<string>(GAME_CATEGORIES.map((c) => c.key));
    for (const def of GAME_REGISTRY) {
      expect(keys.has(def.category), `${def.key} has an unknown category`).toBe(true);
      expect(gameCategoryForKey(def.key)).toBe(def.category);
    }
    expect(GAME_CATEGORIES.at(-1)?.key).toBe("other");
    expect(gameCategoryForKey(null)).toBe("other");
    expect(gameCategoryForKey("not-a-game")).toBe("other");
    expect(gameCategoryLabel("words")).toBe("Word games");
  });

  it("official listing = catalog registry games + reviewed extras", () => {
    expect(isOfficiallyListed({ gameKey: "wordle", normalizedUrl: "x" })).toBe(true);
    // Detection-only registry games are not listed.
    expect(isOfficiallyListed({ gameKey: "heardle", normalizedUrl: "x" })).toBe(false);
    expect(isOfficiallyListed({ gameKey: null, normalizedUrl: "never-reviewed.example" })).toBe(
      false,
    );
    expect(gameCategoryFor({ gameKey: "globle", normalizedUrl: "x" })).toBe("geography");
    expect(gameCategoryFor({ gameKey: null, normalizedUrl: "never-reviewed.example" })).toBe(
      "other",
    );
  });

  it("an unlisted game takes its reviewed type, and that never lists it", () => {
    const keys = new Set<string>(GAME_CATEGORIES.map((c) => c.key));
    const listedUrls = new Set([
      ...OFFICIAL_CATALOG_EXTRAS.map((e) => e.normalizedUrl),
      ...CATALOG_GAME_DEFINITIONS.map((d) => normalizeGameUrl(d.canonicalUrl)),
    ]);
    const urls = Object.keys(UNLISTED_GAME_CATEGORIES);
    expect(urls).toEqual([...urls].sort());
    for (const [url, category] of Object.entries(UNLISTED_GAME_CATEGORIES)) {
      expect(keys.has(category), `${url} has an unknown category`).toBe(true);
      expect(listedUrls.has(url), `${url} is listed; its category belongs on the extra`).toBe(
        false,
      );
      expect(isOfficiallyListed({ gameKey: null, normalizedUrl: url })).toBe(false);
      expect(gameCategoryFor({ gameKey: null, normalizedUrl: url })).toBe(category);
    }
    expect(gameCategoryFor({ gameKey: null, normalizedUrl: "constructor" })).toBe("other");
  });

  it("a declined game is sorted, has a reason and is never listed", () => {
    const urls = Object.keys(DECLINED_CATALOG_GAMES);
    expect(urls).toEqual([...urls].sort());
    for (const [url, reason] of Object.entries(DECLINED_CATALOG_GAMES)) {
      expect(reason.trim().length, `${url} needs a reason`).toBeGreaterThan(0);
      expect(isOfficiallyListed({ gameKey: null, normalizedUrl: url }), url).toBe(false);
      expect(catalogDeclineReason(url)).toBe(reason);
    }
    expect(catalogDeclineReason("constructor")).toBe(null);
  });

  it("every catalog game has a spec (catalog implies parseable)", () => {
    for (const def of CATALOG_GAME_DEFINITIONS) {
      expect(def.spec, def.key).not.toBe(null);
    }
  });
});

// Share texts below are real prod shapes (sampled from game_scores.score_raw)
// unless noted.
describe("score parsing per game", () => {
  it("anthropeum captures the points before the `·`, not the date in the header", () => {
    expect(
      parse(
        "anthropeum",
        "Anthropeum.com · Jun 14 2026\n🟨🟨🟨🟨🟩🟦🟩🟥🟦🟩\n62,090 · top 38% of players today!",
      ),
    ).toBe(62090);
  });

  it("maptap", () => {
    expect(
      parse("maptap", "www.maptap.gg June 11\n94🎉 96🔥 95🏅 91👑 95🏆\nFinal score: 938"),
    ).toBe(938);
  });

  it("globle", () => {
    expect(
      parse(
        "globle",
        "🌎 Jun 11, 2026 🌍\n🔥 11 | Avg. Guesses: 6.85\n🟥🟥🟩 = 3\n\nhttps://globle-game.com\n#globle",
      ),
    ).toBe(3);
  });

  it("globle with a hand-typed marker after the score", () => {
    expect(parse("globle", "🟨🟨🟧🟥🟥🟩 = 13(cheated)\nhttps://globle-game.com")).toBe(13);
  });

  it("satle", () => {
    expect(parse("satle", "🛰Satle #369 4/6\n🟥🟥🟥🟩⬜⬜\nhttps://satle.ca")).toBe(4);
  });

  // Satle writes 6/6 for a win on the last guess and for a loss.
  it.each<[string, string, number | null, string | null]>([
    ["all red", "🛰Satle #522 6/6\n🟥🟥🟥🟥🟥🟥\nhttps://satle.ca", null, "🟥🟥🟥🟥🟥🟥 X/6"],
    ["final green", "🛰Satle #522 6/6\n🟥🟥🟥🟥🟥🟩\nhttps://satle.ca", 6, "🟥🟥🟥🟥🟥🟩 6/6"],
    ["X/6", "🛰Satle #522 X/6\n🟥🟥🟥🟥🟥🟥\nhttps://satle.ca", null, "🟥🟥🟥🟥🟥🟥 X/6"],
    ["header only", "🛰Satle #522 6/6\nhttps://satle.ca", 6, null],
    ["header-only X/6", "🛰Satle #522 X/6", null, null],
    ["CRLF and a blank line", "Satle #522 6/6\r\n\r\n🟥🟥🟥🟥🟥🟥\r\n", null, "🟥🟥🟥🟥🟥🟥 X/6"],
    ["emoji variation selectors", "Satle #522 6/6\n🟥️🟥️🟥️🟥️🟥️🟥️", null, "🟥🟥🟥🟥🟥🟥 X/6"],
    ["a typed note first", "Satle #522 6/6 so close\n🟥🟥🟥🟥🟥🟥", null, "🟥🟥🟥🟥🟥🟥 X/6"],
    ["grid on the header line", "Satle #522 6/6 🟥🟥🟥🟥🟥🟥", null, "🟥🟥🟥🟥🟥🟥 X/6"],
    ["five red", "Satle #522 6/6\n🟥🟥🟥🟥🟥", 6, "🟥🟥🟥🟥🟥 6/6"],
    ["seven red", "Satle #522 6/6\n🟥🟥🟥🟥🟥🟥🟥", 6, "🟥🟥🟥🟥🟥🟥🟥 6/6"],
    ["six red then green", "Satle #522 6/6\n🟥🟥🟥🟥🟥🟥 🟩", 6, "🟥🟥🟥🟥🟥🟥 🟩 6/6"],
    ["six red under 5/6", "Satle #522 5/6\n🟥🟥🟥🟥🟥🟥", 5, "🟥🟥🟥🟥🟥🟥 5/6"],
  ])("satle: %s", (_name, raw, value, summary) => {
    expect(parse("satle", raw)).toBe(value);
    expect(gameDefinitionForKey("satle")?.formatShareBody?.(raw)).toBe(summary);
  });

  it("travle", () => {
    expect(parse("travle", "#travle #1275 +1\n✅✅✅🟧✅\nhttps://travle.earth")).toBe(1);
    expect(parse("travle", "#travle #1251 +0 (Perfect)\n✅✅✅\nhttps://travle.earth")).toBe(0);
  });

  it("wordle (and a failed X/6 has no score)", () => {
    expect(parse("wordle", "Wordle 1,127 3/6\n\n🟨⬛⬛⬛⬛\n🟩🟩🟩🟩🟩")).toBe(3);
    expect(parse("wordle", "Wordle 1,127 X/6\n\n🟨⬛⬛⬛⬛")).toBe(null);
  });

  it("worldle", () => {
    expect(parse("worldle", "#Worldle #842 3/6 (100%)\n🟩🟩🟩🟨⬜")).toBe(3);
  });

  it("tradle (and a failed X/6 has no score)", () => {
    expect(
      parse(
        "tradle",
        "#Tradle #1558 4/6\n🟩🟩🟩⬜⬜\n🟩🟩🟩🟩🟨\n🟩🟩🟩🟩🟨\n🟩🟩🟩🟩🟩\nhttps://tradle.net/",
      ),
    ).toBe(4);
    expect(parse("tradle", "#Tradle #1557 X/6\n🟩🟩🟩⬜⬜\nhttps://tradle.net/")).toBe(null);
  });

  it("dailytens counts 🏆, scores all-❌ as 0, and a URL-only share as null", () => {
    const grid =
      "https://dailytens.com/?ref=987694\nDailyTens #766\n\n     🏆    🏆\n     🏆    🏆\n     🏆    ❌\n     ❌    ❌\n     🏆    🏆";
    expect(parse("dailytens", grid)).toBe(7);
    expect(parse("dailytens", "DailyTens #1\n❌ ❌")).toBe(0);
    expect(parse("dailytens", "https://dailytens.com/?ref=944415")).toBe(null);
  });

  it("geosports (comma-formatted perfect round parses to 1000)", () => {
    expect(
      parse("geosports", "GeoSports · June 11th\n🟡🟡🔴🟡🟢\n711 / 1,000\nwww.geosports.app"),
    ).toBe(711);
    expect(parse("geosports", "GeoSports · June 12th\n🟢🟢🟢🟢🟢\n1,000 / 1,000")).toBe(1000);
  });

  it("framed scores by guess position, not the puzzle number", () => {
    expect(parse("framed", "Framed #1234\n🎥 🟥 🟥 🟩 ⬛ ⬛ ⬛\nhttps://framed.wtf")).toBe(3);
    expect(parse("framed", "Framed #1234\n🎥 🟩 ⬛ ⬛ ⬛ ⬛ ⬛")).toBe(1);
    // A loss has no numeric score (was: everyone tied on the puzzle number).
    expect(parse("framed", "Framed #1234\n🎥 🟥 🟥 🟥 🟥 🟥 🟥")).toBe(null);
  });

  it("nyt-mini parses the solve time in seconds, not the date", () => {
    expect(parse("nyt-mini", "I solved the 6/10/2026 New York Times Mini Crossword in 0:30!")).toBe(
      30,
    );
    expect(
      parse(
        "nyt-mini",
        "I solved the 6/10/2026 New York Times Mini Crossword in 1:05!\nhttps://www.nytimes.com/crosswords/game/mini",
      ),
    ).toBe(65);
  });

  it("connections counts guess rows", () => {
    expect(
      parse("connections", "Connections\nPuzzle #745\n🟨🟨🟨🟨\n🟩🟩🟩🟩\n🟦🟦🟦🟦\n🟪🟪🟪🟪"),
    ).toBe(4);
  });

  it("strands counts hints, perfect game scores 0, gridless yields null", () => {
    expect(parse("strands", 'Strands #432\n"Today\'s theme"\n💡🔵🔵🟡\n🔵🔵🔵🔵')).toBe(1);
    expect(parse("strands", "Strands #432\n🔵🔵🟡🔵\n🔵🔵🔵🔵")).toBe(0);
    expect(parse("strands", "https://www.nytimes.com/games/strands")).toBe(null);
  });

  it("spelling-bee maps the rank word", () => {
    expect(parse("spelling-bee", "I just hit Genius on Spelling Bee.")).toBe(9);
    expect(parse("spelling-bee", "I just hit Queen Bee on Spelling Bee!")).toBe(10);
  });
});

describe("share-text detection", () => {
  const cases: [string, string][] = [
    [
      "anthropeum",
      "Anthropeum.com · Jun 14 2026\n🟨🟨🟨🟨🟩🟦🟩🟥🟦🟩\n62,090 · top 38% of players today!",
    ],
    ["maptap", "www.maptap.gg June 11\nFinal score: 938"],
    ["dailytens", "DailyTens #766\n🏆 ❌"],
    ["satle", "🛰Satle #369 4/6"],
    ["travle", "#travle #1275 +1"],
    ["globle", "🟥🟥🟩 = 3\nhttps://globle-game.com\n#globle"],
    ["worldle", "#Worldle #842 3/6 (100%)"],
    ["tradle", "#Tradle #1558 4/6"],
    ["geosports", "GeoSports · June 11th\n711 / 1,000"],
    ["ethnoguessr", "I scored an average of 3197 over 10 rounds in today's EthnoGuessr!"],
    ["framed", "Framed #1234\n🎥 🟥 🟩"],
    ["heardle", "#Heardle #123"],
    ["connections", "Connections\nPuzzle #745\n🟨🟨🟨🟨"],
    ["strands", 'Strands #432\n"Today\'s theme"'],
    ["nyt-mini", "I solved the 6/10/2026 New York Times Mini Crossword in 0:30!"],
    ["spelling-bee", "I just hit Genius on Spelling Bee."],
    ["wordle", "Wordle 1,127 3/6"],
  ];

  it.each(cases)("%s share is detected as itself", (key, raw) => {
    expect(matchShareText(raw)?.key).toBe(key);
  });

  it("Worldle and Tradle don't fall through to Wordle", () => {
    expect(matchShareText("#Worldle #842 3/6")?.key).toBe("worldle");
    expect(matchShareText("#Tradle #1558 4/6")?.key).toBe("tradle");
  });

  it("unknown text matches nothing", () => {
    expect(matchShareText("just some chat message with a 42 in it")).toBe(null);
  });
});

describe("identifyGameByUrl", () => {
  it("identifies official games from their host/path", () => {
    expect(identifyGameByUrl("https://www.nytimes.com/games/wordle/index.html")?.key).toBe(
      "wordle",
    );
    expect(identifyGameByUrl("nytimes.com/games/connections")?.key).toBe("connections");
    expect(identifyGameByUrl("https://globle-game.com/daily")?.key).toBe("globle");
  });

  it("does not claim a third-party host that merely contains a game's name", () => {
    // Le Mot (French Wordle) — the bug report: "Play Le Mot opens Wordle".
    expect(identifyGameByUrl("https://wordle.louan.me")).toBe(null);
    expect(identifyGameByUrl("wordle.louan.me")).toBe(null);
    expect(identifyGameByUrl("https://connections.swellgarfo.com")).toBe(null);
    // …while the name match still works for titles.
    expect(identifyGame(["Wordle"])?.key).toBe("wordle");
  });

  it("returns null for empty input", () => {
    expect(identifyGameByUrl("")).toBe(null);
    expect(identifyGameByUrl(null)).toBe(null);
  });
});

describe("identifyGame", () => {
  it("identifies from any identity field", () => {
    expect(identifyGame(["Daily Tens", "https://dailytens.com/"])?.key).toBe("dailytens");
    expect(identifyGame([null, null, "maptap.gg"])?.key).toBe("maptap");
    expect(identifyGame(["globle-game.com/daily"])?.key).toBe("globle");
  });

  it("identifies NYT Mini from its title", () => {
    expect(identifyGame(["NYT Mini", "https://www.nytimes.com/crosswords/game/mini"])?.key).toBe(
      "nyt-mini",
    );
  });

  it("identifies ethnoguessr from its title or hbd.gg url", () => {
    expect(identifyGame(["EthnoGuessr", "https://hbd.gg/play"])?.key).toBe("ethnoguessr");
    expect(identifyGame([null, null, "hbd.gg"])?.key).toBe("ethnoguessr");
  });

  it("every registry game has at least one URL pattern", () => {
    for (const def of GAME_REGISTRY) {
      expect(def.identifyUrlPatterns.length, def.key).toBeGreaterThan(0);
    }
  });

  it("returns null for unknown identity and empty input", () => {
    expect(identifyGame(["My custom leaderboard", "https://example.com"])).toBe(null);
    expect(identifyGame([])).toBe(null);
    expect(identifyGame([null, undefined])).toBe(null);
  });

  it("catalogOnly skips detection-only games", () => {
    expect(identifyGame(["Heardle"])?.key).toBe("heardle");
    expect(identifyGame(["Heardle"], { catalogOnly: true })).toBe(null);
  });
});

describe("isResultlessShare", () => {
  it("URL-only and hashtag-only shares are resultless", () => {
    expect(isResultlessShare("https://dailytens.com/?ref=944415")).toBe(true);
    expect(isResultlessShare("https://x.com/a\n#globle\n\n")).toBe(true);
    expect(isResultlessShare("")).toBe(true);
    expect(isResultlessShare(null)).toBe(true);
  });

  it("a real result is not resultless", () => {
    expect(isResultlessShare("Wordle 1,127 3/6\n🟩🟩🟩🟩🟩")).toBe(false);
  });
});

describe("formatShareBody", () => {
  it("anthropeum drops the header + the `top N%` brag, keeping grid + bare score", () => {
    const def = gameDefinitionForKey("anthropeum")!;
    expect(
      def.formatShareBody!(
        "Anthropeum.com · Jun 14 2026\n🟨🟨🟨🟨🟩🟦🟩🟥🟦🟩\n62,090 · top 38% of players today!",
      ),
    ).toBe("🟨🟨🟨🟨🟩🟦🟩🟥🟦🟩 62,090");
  });

  it("maptap drops the URL/date header, keeps rounds + final score", () => {
    const def = gameDefinitionForKey("maptap")!;
    expect(
      def.formatShareBody!("www.maptap.gg June 11\n94🎉 96🔥 95🏅 91👑 95🏆\nFinal score: 938"),
    ).toBe("94🎉 96🔥 95🏅 91👑 95🏆\nFinal score: 938");
  });

  it("dailytens transposes the 5×2 grid into two rows of five", () => {
    const def = gameDefinitionForKey("dailytens")!;
    const raw =
      "DailyTens #766\n\n     🏆    🏆\n     🏆    🏆\n     🏆    ❌\n     ❌    ❌\n     🏆    🏆";
    expect(def.formatShareBody!(raw)).toBe("🏆🏆🏆❌🏆\n🏆🏆❌❌🏆");
  });

  it("tradle collapses the guess grid to a greens sparkline + fraction", () => {
    const def = gameDefinitionForKey("tradle")!;
    expect(
      def.formatShareBody!(
        "#Tradle #1558 4/6\n🟩🟩🟩⬜⬜\n🟩🟩🟩🟩🟨\n🟩🟩🟩🟩🟨\n🟩🟩🟩🟩🟩\nhttps://tradle.net/",
      ),
    ).toBe("🟩 3·4·4·5 4/6");
    // URL-only share defers to the fallback.
    expect(def.formatShareBody!("https://tradle.net/")).toBe(null);
  });

  it("worldle collapses like tradle, ignoring arrows and the bonus-star line", () => {
    const def = gameDefinitionForKey("worldle")!;
    expect(
      def.formatShareBody!(
        "#Worldle #1287 (27.08.2026) 4/6 (100%)\n🟩🟩🟩🟨⬜⬅️\n🟩🟩🟩🟩🟨↗️\n🟩🟩🟩🟩🟨➡️\n🟩🟩🟩🟩🟩🎉\n⭐🧭📍\nhttps://worldle.teuteuf.fr",
      ),
    ).toBe("🟩 3·4·4·5 4/6");
    // A failed day keeps the X/6 fraction.
    expect(
      def.formatShareBody!("#Worldle #1287 X/6\n🟩🟨⬜⬜⬜⬆️\nhttps://worldle.teuteuf.fr"),
    ).toBe("🟩 1 X/6");
  });

  it("nyt-mini renders the time as keycap digits", () => {
    const def = gameDefinitionForKey("nyt-mini")!;
    expect(
      def.formatShareBody!("I solved the 6/10/2026 New York Times Mini Crossword in 0:30!"),
    ).toBe("0️⃣:3️⃣0️⃣");
  });

  it("geosports keeps the grid + score line", () => {
    const def = gameDefinitionForKey("geosports")!;
    expect(
      def.formatShareBody!(
        "GeoSports — Daily sports geography game\nGeoSports · June 11th\n🟡🟡🔴🟡🟢\n711 / 1,000\nwww.geosports.app",
      ),
    ).toBe("🟡🟡🔴🟡🟢\n711 / 1,000");
  });

  it("ethnoguessr shows just the average score, dropping the per-round brag", () => {
    const def = gameDefinitionForKey("ethnoguessr")!;
    expect(
      def.formatShareBody!(
        "I scored an average of 3197 over 10 rounds in today's EthnoGuessr! Can you beat my score of 5000 points on round 2? Play now at https://hbd.gg/play/",
      ),
    ).toBe("3197");
    // Unknown variant (no "average of") defers to the cleaned-text fallback.
    expect(def.formatShareBody!("EthnoGuessr — no score here")).toBe(null);
  });
});
