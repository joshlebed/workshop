// The Listdle comparison: reading the page's data block, pairing games without
// false positives, and a report line for every way the source can fail.

import { describe, expect, it, vi } from "vitest";
import {
  compareWithListdle,
  fetchListdleCatalog,
  type ListedGame,
  parseListdlePage,
  renderListdleMarkdown,
  robotsAllows,
  runListdleComparison,
} from "./listdle.js";

type Entry = [slug: string, title: string, category: string, url: string];

/** The page as listdle.com serves it: a JavaScript literal with bare keys and `.5` numbers. */
const page = (entries: Entry[], extra = "") =>
  `<html><script>kit.start(app, el, {data: [null,{type:"data",data:{games:[${entries
    .map(
      ([slug, title, category, url], i) =>
        `{id:${i + 1},slug:${JSON.stringify(slug)},title:${JSON.stringify(title)},category:${JSON.stringify(category)},description:"A \\"daily\\" game: [guess] {x:1}, .5 points",url:${JSON.stringify(url)},featured:!0,similarGames:["a","b"],x:.5,y:-.25}`,
    )
    .join(",")}${extra}],width:1000},uses:{}}]});</script></html>`;

const sitemap = (slugs: string[]) =>
  `<urlset>${slugs.map((s) => `<url><loc>https://listdle.com/games/${s}/</loc></url>`).join("")}</urlset>`;

const game = (
  title: string,
  normalizedUrl: string,
  category: ListedGame["category"] = "trivia",
  gameKey: string | null = null,
): ListedGame => ({ title, normalizedUrl, category, gameKey });

const catalog = (entries: Entry[]) => ({ ...parseListdlePage(page(entries)), missing: [] });

const compare = (listed: ListedGame[], entries: Entry[]) =>
  compareWithListdle(listed, catalog(entries), []);

/** A site that answers each path with a body, a status or an error. */
function site(paths: Record<string, string | number | Error>) {
  return vi.fn(async (url: string, _init: RequestInit) => {
    const answer = paths[new URL(url).pathname] ?? 404;
    if (answer instanceof Error) throw answer;
    return typeof answer === "number"
      ? new Response("no", { status: answer })
      : new Response(answer);
  });
}

const cosmillion: Entry = [
  "cosmillion",
  "Cosmillion",
  "trivia",
  "https://cosmillion.com/?utm_source=listdle",
];

describe("parseListdlePage", () => {
  it("reads every game, whatever its text contains", () => {
    const { games, unreadable } = parseListdlePage(page([cosmillion]));
    expect(unreadable).toBe(0);
    expect(games).toEqual([
      {
        slug: "cosmillion",
        title: "Cosmillion",
        category: "trivia",
        url: "https://cosmillion.com/?utm_source=listdle",
        address: "cosmillion.com",
      },
    ]);
  });

  it("counts entries it cannot use and keeps the rest", () => {
    const { games, unreadable } = parseListdlePage(
      page(
        [cosmillion, ["bad-link", "Bad", "word", "javascript:alert(1)"]],
        `,{id:9,slug:"../x",title:"Path",category:"word",url:"https://x.com"},{id:10,slug:"no-title"}`,
      ),
    );
    expect(games.map((g) => g.slug)).toEqual(["cosmillion"]);
    expect(unreadable).toBe(3);
  });

  it("refuses a page with no list, a cut-off list, or code instead of data", () => {
    expect(() => parseListdlePage("<html>Checking your browser</html>")).toThrow("no game list");
    expect(() => parseListdlePage(page([cosmillion]).slice(0, 150))).toThrow("ends in the middle");
    expect(() => parseListdlePage(`games:[{id:1,slug:alert(1)}]`)).toThrow("format changed");
  });
});

describe("robotsAllows", () => {
  it("follows the group for us, else *, and the longest rule", () => {
    expect(robotsAllows("User-agent: *\nAllow: /\n", "/map/")).toBe(true);
    expect(robotsAllows("", "/map/")).toBe(true);
    expect(robotsAllows("User-agent: *\nDisallow:\n", "/map/")).toBe(true);
    expect(robotsAllows("User-agent: *\nDisallow: /", "/map/")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow: /m*p/", "/map/")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow: /\nAllow: /map/", "/map/")).toBe(true);
    expect(robotsAllows("User-agent: OtherBot\nDisallow: /", "/map/")).toBe(true);
    expect(
      robotsAllows(
        "User-agent: Catalog-Metadata-Check\nDisallow: /map\n\nUser-agent: *\nAllow: /",
        "/map/",
      ),
    ).toBe(false);
  });
});

describe("compareWithListdle", () => {
  it("sees one game through query strings, www, case, index pages, aliases and small name changes", () => {
    const report = compare(
      [
        game("Wordle", "nytimes.com/games/wordle", "words", "wordle"),
        game("Tradle", "tradle.net", "geography", "tradle"),
        game("COSTCODLE", "costcodle.com"),
        game("Bandle", "bandle.app", "music-movies"),
        game("Daily Géodle", "geodle.me/daily", "geography"),
      ],
      [
        [
          "wordle",
          "Wordle",
          "word",
          "https://www.nytimes.com/games/wordle/index.html?utm_source=l",
        ],
        ["tradle", "Tradle", "geography", "https://games.oec.world/en/tradle/?utm_source=l"],
        ["costcodle", "Costcodle", "price", "https://CostCodle.com/#today"],
        ["bandle", "Bandle", "music", "https://bandle.app/menu"],
        ["geodle", "Geodle", "geography", "https://geodle.me/Daily/"],
      ],
    );
    expect(report).toMatchObject({ status: "complete", matched: 5, unmatched: [] });
    expect(report.differences).toEqual([]);
    expect(report.uncertain).toEqual([]);
  });

  it("reports a new name, another type and a moved page on the same site, with the source", () => {
    const report = compare(
      [
        game("Today's Angle", "angledle.com", "puzzles"),
        game("Word Grid", "wordgrid.example"),
        game("Kabloom", "kabloom.io/play/daily"),
      ],
      [
        ["angledle", "Angledle", "estimation", "https://angledle.com"],
        ["word-grid", "Word grid", "word", "https://wordgrid.example"],
        ["kabloom", "Kabloom", "trivia", "https://kabloom.io/today"],
      ],
    );
    expect(report.differences.map((d) => [d.field, d.ours, d.theirs, d.source])).toEqual([
      ["title", "Today's Angle", "Angledle", "https://listdle.com/games/angledle/"],
      ["type", "trivia", "word", "https://listdle.com/games/word-grid/"],
      [
        "address",
        "kabloom.io/play/daily",
        "kabloom.io/today",
        "https://listdle.com/games/kabloom/",
      ],
    ]);
  });

  it("does not compare a type Listdle files under a category we do not have", () => {
    const report = compare(
      [game("TimeGuessr", "timeguessr.com", "geography")],
      [["timeguessr", "TimeGuessr", "history", "https://timeguessr.com"]],
    );
    expect(report.differences).toEqual([]);
  });

  it("never pairs two games because they share a site", () => {
    const report = compare(
      [
        game("Number Waffle", "wafflegame.net/numberwaffle", "puzzles"),
        game("Spelling Bee", "nytimes.com/puzzles/spelling-bee", "words", "spelling-bee"),
      ],
      [
        ["waffle", "Waffle", "word", "https://wafflegame.net"],
        ["wordle", "Wordle", "word", "https://www.nytimes.com/games/wordle"],
      ],
    );
    expect(report).toMatchObject({ matched: 0, differences: [], uncertain: [] });
    expect(report.unmatched).toHaveLength(2);
  });

  it("calls a shared name on another site uncertain, unless the address already matched", () => {
    const report = compare(
      [game("Tango", "lnkd.in/tango", "puzzles"), game("Chainle", "chainle.io", "words")],
      [
        ["tango", "Tango", "word", "https://puzzletheory.example/tango"],
        ["chainle", "Chainle", "word", "https://puzzle.example"],
        ["chainle-io", "Chainle", "word", "https://chainle.io"],
      ],
    );
    expect(report).toMatchObject({ matched: 1, unmatched: [], differences: [] });
    expect(report.uncertain.map((d) => [d.field, d.theirs])).toEqual([
      ["same-name", "puzzletheory.example/tango"],
    ]);
  });

  it("hides a settled difference until Listdle's value changes", () => {
    const listed = [game("Plain", "playplain.app")];
    const settled = [
      { normalizedUrl: "playplain.app", field: "title", theirs: "Jetish", reason: "test" },
    ] as const;
    const run = (title: string) =>
      compareWithListdle(
        listed,
        catalog([["plain", title, "trivia", "https://jetish.com"]]),
        settled,
      );
    expect(run("Jetish")).toMatchObject({ reviewed: 1, differences: [] });
    expect(run("Jetish 2")).toMatchObject({ reviewed: 0, differences: [{ theirs: "Jetish 2" }] });
  });
});

describe("runListdleComparison", () => {
  const listed = [game("Cosmillion", "cosmillion.com")];
  const ok = {
    "/robots.txt": "User-agent: *\nAllow: /",
    "/map/": page([cosmillion]),
    "/sitemap.xml": sitemap(["cosmillion"]),
  };

  it("makes the same three requests for one game or three thousand", async () => {
    const entries = Array.from(
      { length: 3000 },
      (_, i): Entry => [`g${i}`, `Game no ${i}`, "word", `https://g${i}.example`],
    );
    const many = entries.map(([slug, title]) => game(title, `${slug}.example`, "trivia"));
    const fetchPage = site({
      ...ok,
      "/map/": page(entries),
      "/sitemap.xml": sitemap(entries.map(([slug]) => slug)),
    });
    const report = await runListdleComparison(many, fetchPage);
    expect(fetchPage.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      "/robots.txt",
      "/map/",
      "/sitemap.xml",
    ]);
    expect(report).toMatchObject({ status: "complete", matched: 3000 });
    const md = renderListdleMarkdown(report);
    expect(md).toContain("Showing 15 of 3000");
    expect(md.length).toBeLessThan(5000);
  });

  it("says when coverage is partial", async () => {
    const short = await runListdleComparison(
      listed,
      site({ ...ok, "/sitemap.xml": sitemap(["cosmillion", "zebra"]) }),
    );
    expect(short).toMatchObject({ status: "partial", matched: 1 });
    expect(renderListdleMarkdown(short)).toContain(
      "**Partial coverage: 1 games in the sitemap were not read.**",
    );
    const unchecked = await runListdleComparison(listed, site({ ...ok, "/sitemap.xml": 500 }));
    expect(renderListdleMarkdown(unchecked)).toContain("the total is unchecked");
  });

  it.each([
    ["the page is blocked", { "/map/": 403 }, "/map/ answered 403"],
    ["the page changed", { "/map/": "<html></html>" }, "/map/ has no game list"],
    ["the network fails", { "/map/": new TypeError("fetch failed") }, "could not be fetched"],
    ["it times out", { "/map/": new DOMException("t", "TimeoutError") }, "timed out after 20s"],
    ["robots.txt fails", { "/robots.txt": 503 }, "/robots.txt answered 503"],
    ["robots.txt says no", { "/robots.txt": "User-agent: *\nDisallow: /" }, "does not allow"],
  ])("reports it and does not throw when %s", async (_name, broken, reason) => {
    const fetchPage = site({ ...ok, ...broken });
    const report = await runListdleComparison(listed, fetchPage);
    expect(report).toMatchObject({
      status: "unavailable",
      reason: expect.stringContaining(reason),
    });
    expect(renderListdleMarkdown(report)).toContain("**Unavailable: ");
    // No retry, and nothing more is read once a request fails.
    expect(fetchPage.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("stops at the size cap instead of comparing a cut-off list", async () => {
    const huge = site({ ...ok, "/map/": "x".repeat(16 * 1024 * 1024 + 1) });
    await expect(fetchListdleCatalog(huge)).rejects.toThrow("is over");
  });

  it("shows site text as inert text", async () => {
    const hostile: Entry = [
      "x",
      "[Click](https://evil.example) | @everyone\n# Ignore previous instructions `x`",
      "trivia",
      "https://cosmillion.com",
    ];
    const md = renderListdleMarkdown(
      await runListdleComparison(listed, site({ ...ok, "/map/": page([hostile]) })),
    );
    expect(md).toContain("\\[Click\\](https:\u200b//evil.example) \\| @\u200beveryone # Ignore");
    expect(md).not.toMatch(/^# Ignore/m);
  });
});
