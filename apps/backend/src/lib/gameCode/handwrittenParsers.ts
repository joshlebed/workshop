// Hand-written `parse` code for games whose taught parser went wrong. Each
// block satisfies the stored-code contract in README.md and is installed with
// `admin:game-code --handwritten` (the script validates it together with
// any matching formatter against the game's stored scores and records a
// `game_code_revisions` row). The database is what executes; this file is the
// reviewed source, pinned by handwrittenParsers.test.ts.

// biome-ignore-all lint/complexity/noUselessStringRaw: every block is String.raw so a regex added later keeps its backslashes

import { SCORECARDS } from "./scorecards.js";

interface HandwrittenParser {
  /** `game_key` for a registry game, `normalized_url` for a taught one. */
  ref: string;
  title: string;
  /** The stored `parse_code`. */
  parse: string;
  scoreUnit?: "seconds" | undefined;
  /** Shares in the shapes prod holds, with the value each must read to (null = no result). */
  examples: ReadonlyArray<{ raw: string; expected: number | null }>;
  /** Texts that are not this game's score: each must throw (stored as `failed`). */
  rejects: readonly string[];
}

const NNBSP = " ";
const LINK = "https://jetish.com/c/ABC123";

export const HANDWRITTEN_PARSERS: readonly HandwrittenParser[] = [
  ...SCORECARDS,
  {
    // Plain (renamed Jetish in Dec 2026; playplain.app now redirects to
    // jetish.com). The score is the distance flown, in metres, higher is better.
    // The game ships in 18 languages, so thousands are grouped with a comma,
    // a dot, an apostrophe or a (narrow) no-break space: `3 986 m` is 3986,
    // never 3 (teach v2 learned "the first digit" from two players who picked
    // the `3` chip of a split number, Dec 11 2026). Players also paste the
    // distance alone (`3,559`, `5,606m`), which reads the same way. The header
    // may say Jetish one day; both names are read.
    ref: "playplain.app",
    title: "Plain",
    parse: String.raw`
// A distance: digits, optionally grouped in threes.
var DISTANCE = "(\\d{1,3}(?:[,.' \\u00A0\\u202F\\u2009]\\d{3})+|\\d+)";

function metres(text) {
  var n = Number(text.replace(/[^\d]/g, ""));
  if (!Number.isFinite(n) || n > 1e9) throw new Error("invalid distance");
  return n;
}

function parse(raw) {
  var text = String(raw);
  var share = text.match(
    new RegExp("^\\s*(?:Plain|Jetish)\\b[^\\n]*?" + DISTANCE + "[ \\u00A0\\u202F]*m\\s*$", "imu")
  );
  if (share) return metres(share[1]);
  // The distance on its own, as some players paste it.
  var bare = text.trim().match(new RegExp("^" + DISTANCE + "\\s*m?$", "iu"));
  if (bare) return metres(bare[1]);
  throw new Error("not a Plain share");
}
`.trimStart(),
    examples: [
      { raw: `Plain #52 ✈️ 4,102 m\n🎯🎯🟥🟥🟥🟥🎯\n${LINK}`, expected: 4102 },
      { raw: `Plain #55 ✈️ 1,353 m\n🟥🟧🟧🟥🟥🟥🟨\n${LINK}`, expected: 1353 },
      {
        raw: `Plain #54 ✈️ 3${NNBSP}986 m\n🎯🎯🟧🟨🟥🟥🟥\nTop 40 % aujourd’hui\nTu peux faire mieux ? 👇\n${LINK}`,
        expected: 3986,
      },
      { raw: `Plain #30 ✈️ 6 651 m\n🎯🎯🟧🟨🟨🎯🟨\nTop 3 % aujourd’hui`, expected: 6651 },
      {
        raw: `Plain #40 ✈️ 6.651 m\n🎯🟩🟧🟨🟨🎯🟨\nTop 3 % heute · 🔥 5-Tage-Serie`,
        expected: 6651,
      },
      { raw: `Plain #40 ✈️ 6'651 m\n🎯🟩🟧🟨🟨🎯🟨`, expected: 6651 },
      { raw: `Plain #34 ✈️ 728 m\n🟥🟥🟨🟥🟥🟥🟧`, expected: 728 },
      { raw: `Plain #40 ✈️ 3,832 m\n🟥🟩🟩🟧🟧🟨🟥\n你能赢我吗？👇`, expected: 3832 },
      {
        raw: `Plain #32 ✈️ 3,832 m\n🟥🟩🟩🟧🟧🟨🟥\n🔥 4-day streak\nCan you beat me? 👇`,
        expected: 3832,
      },
      { raw: `Jetish #60 ✈️ 2,000 m\n🟥🟧🟧🟥🟥🟥🟨\n${LINK}`, expected: 2000 },
      { raw: "3,559", expected: 3559 },
      { raw: "5,606m", expected: 5606 },
      { raw: "2,084\nm", expected: 2084 },
      { raw: "4695", expected: 4695 },
      { raw: " 590 ", expected: 590 },
    ],
    rejects: [
      "",
      "Wordle 1,234 4/6",
      "Plain #54",
      "I flew 3,000 m today",
      `${LINK}`,
      "3,559 points",
      "12,34",
    ],
  },
];
