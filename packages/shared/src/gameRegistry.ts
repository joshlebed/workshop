// The game registry — single source of truth for every known daily game:
// identity (how to recognize the game from an item/url), detection (how to
// recognize its pasted share text), parsing (the score spec), direction, and
// display (how to distill a share into the compact block leaderboards and
// clipboard recaps show).
//
// This replaces three hand-synced catalogs: the backend's GAME_REGEX_CATALOG
// (apps/backend/src/lib/gameScoreRegex.ts), the client's GAME_PATTERNS
// (shareScoreDetection.ts) and the client's per-game FORMATTERS
// (scoresSummary.ts). Adding a game is now one entry here (+ a seed migration
// row when `catalog: true` — games.test.ts enforces the sync).
//
// Pure runtime module exported via the `./gameRegistry` subpath (like
// `./constants` / `./games`): Metro can't resolve the barrel's `.js`
// re-exports, so the client imports this file directly. Runtime imports from
// sibling shared modules are avoided for the same reason — only type imports
// (which Metro elides) are safe.

import type { GameScoreDirection, GameScoreUnit } from "./games.js";
import type { ScoreSpec } from "./scoreParsing.js";

// Detection order matters: more specific games come first so e.g. "Worldle"
// doesn't fall through to a looser Wordle match — keep "wordle" last.
export const GAME_KEYS = [
  "anthropeum",
  "maptap",
  "dailytens",
  "satle",
  "travle",
  "globle",
  "worldle",
  "tradle",
  "geosports",
  "ethnoguessr",
  "framed",
  "heardle",
  "connections",
  "strands",
  "nyt-mini",
  "spelling-bee",
  "wordle",
] as const;

export type GameKey = (typeof GAME_KEYS)[number];

/**
 * Game types — the sections the HighScore catalog groups games under
 * ("organized by game type"). Order here is display order. `other` is the
 * bucket for games the registry doesn't know (user-added URLs); it always
 * renders last.
 */
export const GAME_CATEGORIES = [
  { key: "words", label: "Word games" },
  { key: "geography", label: "Geography" },
  { key: "trivia", label: "Trivia" },
  { key: "puzzles", label: "Puzzles & logic" },
  { key: "music-movies", label: "Music & movies" },
  { key: "sports", label: "Sports" },
  { key: "other", label: "Other" },
] as const;

export type GameCategory = (typeof GAME_CATEGORIES)[number]["key"];

export interface GameDefinition {
  key: GameKey;
  /** Canonical catalog title (what the games table stores). */
  title: string;
  /** Display label for share-detection UI when it differs from `title`. */
  gameLabel?: string;
  /** Must normalize (via `normalizeGameUrl`) to the games-table dedup key. */
  canonicalUrl: string;
  /**
   * True = seeded into the global `games` catalog with `game_key` set, so the
   * backend parses scores via `spec`. False = detection/display only (the
   * backend treats such games as unknown).
   */
  catalog: boolean;
  /** 'desc' = bigger is better, 'asc' = lower is better. */
  scoreDirection: GameScoreDirection;
  /** Set when `spec` reads a time in seconds, so clients show it as one. */
  scoreUnit?: GameScoreUnit;
  /** Game type — the catalog section this game is listed under. */
  category: GameCategory;
  /** How to parse a numeric score out of a share; null = no reliable parse. */
  spec: ScoreSpec | null;
  /**
   * Name patterns: any one matching an item/game's title/siteName/sourceId
   * identifies it. These are loose bare words ("wordle"), so they must never
   * be the only thing run against a URL — Le Mot lives at wordle.louan.me.
   */
  identifyPatterns: RegExp[];
  /** Host/path patterns: any one matching a URL identifies the game. */
  identifyUrlPatterns: RegExp[];
  /** Any one matching a pasted share text identifies the game. */
  shareTextPatterns: RegExp[];
  /**
   * Distill the raw share into the compact block shown under a leaderboard
   * row / recap bullet. Return null to defer to `formatShareBodyFallback`.
   */
  formatShareBody?: (raw: string) => string | null;
}

// ---------------------------------------------------------------------------
// Formatter helpers
// ---------------------------------------------------------------------------

const URL_RE = /\bhttps?:\/\/\S+/gi;

// A Globle grid's final line ends `= N`. Players sometimes hand-append a marker
// after it — real prod shares carry `= 13(cheated)` (a manual, non-genuine-score
// callout people add before sharing anyway). It's freeform human text, so match
// `= N` plus whatever trails it to end-of-line rather than a fixed `(cheated)`
// shape; that keeps the grid-block trimming from falling through to the raw
// date/avg header, while the marker stays on the score line so the recap shows
// the score was flagged.
const GRID_SCORE_TAIL = /=\s*\d+.*$/;

function stripUrlSubstrings(text: string): string {
  return text.replace(URL_RE, "");
}

function nonEmptyLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

/**
 * A "grid-only" line carries only emoji / box-drawing / checkmarks plus an
 * optional `= N` suffix — i.e. no readable English text. Used by per-game
 * formatters to pick the visual grid block out of the raw share.
 */
function isGridOnlyLine(line: string): boolean {
  return !/[A-Za-z0-9]/.test(line.replace(GRID_SCORE_TAIL, ""));
}

/**
 * Wordle-family grid collapse shared by Tradle and Worldle: each guess row's
 * signal is "how many greens until you nailed it", so collapse every colored
 * grid row to its 🟩 count in a single sparkline and suffix the `N/6` (or
 * `X/6`) fraction from the header line matching `headerPattern` —
 * `🟩🟩⬜⬜⬜\n…\n🟩🟩🟩🟩🟩` → `🟩 2·…·5 6/6`. Rows carrying only non-square
 * decorations (Worldle's `⭐🧭📍` bonus line) don't count as guesses. Requires
 * at least one grid row so a URL-only share defers to the fallback.
 */
function greensSparkline(raw: string, headerPattern: RegExp): string | null {
  const lines = nonEmptyLines(stripUrlSubstrings(raw));
  const greens = lines
    .filter((l) => isGridOnlyLine(l) && /[🟩🟨🟧🟥⬜⬛]/u.test(l))
    .map((l) => (l.match(/🟩/gu) ?? []).length);
  if (greens.length === 0) return null;
  const fraction = lines.find((l) => headerPattern.test(l))?.match(/(?:\d+|X)\/\d+/i)?.[0];
  const sparkline = `🟩 ${greens.join("·")}`;
  return fraction ? `${sparkline} ${fraction}` : sparkline;
}

// Satle writes `6/6` whether the sixth guess landed or not, so only the grid
// says which. Matches `6/6` when the first run of squares after it is exactly
// six 🟥. A final 🟩, another number of squares or no grid at all is not a loss.
const SATLE_SQUARE = "(?:🟥|🟧|🟨|🟩|⬜|⬛)";
const SATLE_ALL_RED = `6/6(?:(?!${SATLE_SQUARE})[\\s\\S])*(?:🟥\\uFE0F?\\s*){6}(?!\\s*${SATLE_SQUARE})`;
const SATLE_LOSS_RE = new RegExp(`Satle\\s*#\\d+\\s+${SATLE_ALL_RED}`, "i");

const KEYCAP_DIGITS = ["0️⃣", "1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣"];

function toKeycapDigits(text: string): string {
  return text.replace(/\d/g, (d) => KEYCAP_DIGITS[Number(d)]!);
}

/**
 * Fallback formatter for games without a specific heuristic: strip embedded
 * URLs, drop pure-hashtag lines (`#globle`, `#dailygame`) and blank lines,
 * and otherwise preserve the raw text — including leading whitespace, which
 * some games use to align grids. Returns `null` if nothing's left worth
 * showing.
 */
export function formatShareBodyFallback(raw: string): string | null {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(URL_RE, "").trimEnd())
    .filter((l) => l.trim().length > 0)
    .filter((l) => !/^\s*#\S+\s*$/.test(l));
  return lines.length ? lines.join("\n") : null;
}

/**
 * True when a shared payload carries no postable result — i.e. after removing
 * URLs and pure-hashtag/blank lines, nothing is left. The canonical case is a
 * game whose iOS share hands our extension only its referral link (e.g.
 * `https://dailytens.com/?ref=944415`) with the 🏆/❌ grid silently dropped at
 * the share-sheet boundary. Mirrors the strip rules in `formatShareBodyFallback`
 * so "what we'd refuse to post" matches "what would render as nothing".
 */
export function isResultlessShare(raw: string | null | undefined): boolean {
  const text = raw?.trim() ?? "";
  if (!text) return true;
  return formatShareBodyFallback(text) === null;
}

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

export const GAME_REGISTRY: GameDefinition[] = [
  {
    key: "anthropeum",
    title: "Anthropeum",
    canonicalUrl: "https://anthropeum.com",
    catalog: true,
    scoreDirection: "desc",
    category: "trivia",
    // "62,090 · top 38% of players today!" → 62090 (points; higher is better).
    // The header line's `·` ("Anthropeum.com · Jun 14 2026") has no digits in
    // front of it, so the first `[\d,]+ ·` the capture lands on is the score.
    spec: { rules: [{ kind: "capture", pattern: "([\\d,]+(?:\\.\\d+)?)\\s*·" }] },
    identifyPatterns: [/\banthropeum\b/i],
    identifyUrlPatterns: [/anthropeum\.com/i],
    shareTextPatterns: [/\banthropeum\.com\b/i, /\banthropeum\b/i],
    // Shape: `Anthropeum.com · Jun 14 2026\n🟨🟨🟨🟨🟩🟦🟩🟥🟦🟩\n62,090 · top 38% of players today!`
    // Drop the url/date header line (the filter also catches a trailing
    // `anthropeum.com` link) and trim the `· top N% of players today!` brag off
    // the score line, then collapse the emoji grid + bare score into one clean
    // line. The grid carries no `·`, so the trim leaves it untouched.
    formatShareBody(raw) {
      const lines = nonEmptyLines(raw)
        .filter((l) => !/anthropeum\.com/i.test(l))
        .map((l) => l.replace(/\s*·.*$/, "").trim());
      return lines.length ? lines.join(" ") : null;
    },
  },
  {
    key: "maptap",
    title: "MapTap",
    canonicalUrl: "https://maptap.gg",
    catalog: true,
    scoreDirection: "desc",
    category: "geography",
    // "Final score: 970" → 970
    spec: { rules: [{ kind: "capture", pattern: "Final score:\\s*(\\d+)" }] },
    identifyPatterns: [/\bmap\s*tap\b/i],
    identifyUrlPatterns: [/maptap\.gg/i],
    shareTextPatterns: [/\bmaptap\.gg\b/i, /\bmap\s*tap\b/i],
    // Shape: `www.maptap.gg May 27\n100🎯 95🏆 94🏅 52😔 77😂\nFinal score: 770`
    // Drop the URL/date header line; keep the per-round scoreline and the
    // Final score line verbatim.
    formatShareBody(raw) {
      const lines = nonEmptyLines(stripUrlSubstrings(raw)).filter(
        (l) => !/^(?:www\.)?maptap\.gg\b/i.test(l),
      );
      return lines.length ? lines.join("\n") : null;
    },
  },
  {
    key: "dailytens",
    title: "Daily Tens",
    canonicalUrl: "https://dailytens.com",
    catalog: true,
    scoreDirection: "desc",
    category: "trivia",
    // The share is a 5×2 grid of 🏆 (correct) / ❌ (wrong) for the day's 10
    // questions; score = number of 🏆. `within` keeps a gridless share (just
    // the `?ref=` URL, the grid dropped at the share-sheet boundary) at null
    // instead of a fake 0, while an all-❌ day still scores a legitimate 0.
    spec: { rules: [{ kind: "count", token: "🏆", within: "[🏆❌]" }] },
    identifyPatterns: [/\bdaily\s*tens\b/i],
    identifyUrlPatterns: [/dailytens\.com/i],
    shareTextPatterns: [/\bdaily\s*tens\b\s*#?\d+/i, /\bdailytens\.com\b/i],
    // Shape: `DailyTens #751\n\n     🏆    ❌\n     🏆    🏆\n...` — a 5-row ×
    // 2-col 🏆/❌ grid. Drop the `DailyTens #N` header (the `• Daily Tens`
    // bullet already labels the block) and the column-aligning whitespace,
    // then **transpose** the grid to two rows of five: the left column
    // (top→bottom) becomes the first row, the right column the second. 6 lines
    // collapse to 2. Require at least one grid line so a URL-only share
    // doesn't slip through with just the dailytens.com ref.
    formatShareBody(raw) {
      const cellRows = raw
        .split(/\r?\n/)
        .map((l) => [...l.replace(URL_RE, "").matchAll(/[🏆❌]/gu)].map((m) => m[0]))
        .filter((cells) => cells.length > 0);
      if (cellRows.length === 0) return null;
      const width = cellRows[0]!.length;
      // Only transpose a well-formed rectangular grid; otherwise defer to fallback.
      if (width === 0 || cellRows.some((r) => r.length !== width)) return null;
      const rows: string[] = [];
      for (let c = 0; c < width; c++) {
        rows.push(cellRows.map((r) => r[c]).join(""));
      }
      return rows.join("\n");
    },
  },
  {
    key: "satle",
    title: "Satle",
    canonicalUrl: "https://satle.ca",
    catalog: true,
    scoreDirection: "asc",
    category: "geography",
    // "Satle #449 5/6" → 5. `6/6` over six 🟥 is a loss: no score, like `X/6`.
    spec: {
      rules: [{ kind: "capture", pattern: `Satle\\s*#\\d+\\s+(?!${SATLE_ALL_RED})(\\d+)/6` }],
    },
    identifyPatterns: [/\bsatle\b/i],
    identifyUrlPatterns: [/satle\.ca/i],
    shareTextPatterns: [/\bsatle\s*#\s*\d+/i, /\bsatle\.ca\b/i],
    // Shape: `🛰Satle #468 6/6\n🟥🟥🟥🟥🟥🟩\nhttps://satle.ca`
    // Pull the `N/6` fraction off the header and append it to the grid.
    // Any change here also goes in the stored code (`satle` in the backend's
    // lib/gameCode/scorecards.ts).
    formatShareBody(raw) {
      if (SATLE_LOSS_RE.test(raw)) return "🟥🟥🟥🟥🟥🟥 X/6";
      const lines = nonEmptyLines(stripUrlSubstrings(raw));
      const header = lines.find((l) => /satle/i.test(l));
      const grid = lines.find((l) => isGridOnlyLine(l) && !/satle/i.test(l));
      const fraction = header?.match(/(\d+|X)\/\d+/i)?.[0];
      if (!grid || !fraction) return null;
      return `${grid} ${fraction}`;
    },
  },
  {
    key: "travle",
    title: "Travle",
    gameLabel: "travle",
    canonicalUrl: "https://travle.earth",
    catalog: true,
    scoreDirection: "asc",
    category: "geography",
    // "#travle #1250 +0" → 0 (extra-guess count; lower is better)
    spec: { rules: [{ kind: "capture", pattern: "#travle\\s+#?\\d+\\s+\\+(\\d+)" }] },
    identifyPatterns: [/\btravle\b/i],
    identifyUrlPatterns: [/travle\.earth/i],
    shareTextPatterns: [/#travle\s+#?\d+/i, /\btravle\.earth\b/i],
    // Shape: `#travle #1260 +2\n🟧✅🟩🟧🟩✅✅\nhttps://travle.earth`
    // (perfect: `#travle #1251 +0 (Perfect)`)
    // Pull the `+N` (with optional parenthetical) off the header and append.
    formatShareBody(raw) {
      const lines = nonEmptyLines(stripUrlSubstrings(raw));
      const header = lines.find((l) => /travle/i.test(l));
      const grid = lines.find((l) => isGridOnlyLine(l) && !/travle/i.test(l));
      const score = header?.match(/[+-]\d+(?:\s*\([^)]+\))?/)?.[0];
      if (!grid || !score) return null;
      return `${grid} ${score}`;
    },
  },
  {
    key: "globle",
    title: "Globle",
    canonicalUrl: "https://globle-game.com",
    catalog: true,
    scoreDirection: "asc",
    category: "geography",
    // "⬜⬜🟧🟥🟩 = 5" → 5 (today's guess count; lower is better). No `$`
    // anchor — the share text has a trailing URL + hashtag. There's only one
    // `=` in the canonical Globle share, so this is safe.
    spec: { rules: [{ kind: "capture", pattern: "=\\s*(\\d+)" }] },
    identifyPatterns: [/\bgloble\b/i],
    identifyUrlPatterns: [/globle-game\.com/i],
    shareTextPatterns: [/#globle\b/i, /\bgloble-game\.com\b/i],
    // Shape: `🌎 May 27, 2026 🌍\n🔥 1 | Avg. Guesses: 8.4\n⬜🟨⬜🟧🟩 = 5\n\nhttps://globle-game.com\n#globle`
    // Long runs wrap across multiple grid lines; the final line ends `= N`,
    // with an optional hand-typed marker like `(cheated)` after it (see
    // GRID_SCORE_TAIL).
    formatShareBody(raw) {
      const lines = nonEmptyLines(stripUrlSubstrings(raw));
      const gridStart = lines.findIndex(isGridOnlyLine);
      if (gridStart === -1) return null;
      let gridEnd = -1;
      for (let i = gridStart; i < lines.length; i++) {
        if (GRID_SCORE_TAIL.test(lines[i]!)) {
          gridEnd = i;
          break;
        }
      }
      if (gridEnd === -1) return null;
      return lines.slice(gridStart, gridEnd + 1).join("\n");
    },
  },
  {
    key: "worldle",
    title: "Worldle",
    canonicalUrl: "https://worldle.teuteuf.fr",
    catalog: true,
    scoreDirection: "asc",
    category: "geography",
    // "#Worldle #842 3/6 (100%)" → 3
    spec: { rules: [{ kind: "capture", pattern: "Worldle\\s*#?\\d+\\s+(\\d+)/6" }] },
    identifyPatterns: [/\bworldle\b/i],
    identifyUrlPatterns: [/worldle\.teuteuf\.fr/i],
    shareTextPatterns: [/#?\bWorldle\b\s*#?\d+/i, /\bworldle\.teuteuf\.fr\b/i],
    // Shape: `#Worldle #1287 (27.08.2026) 4/6 (100%)\n🟩🟩🟩🟨⬜⬅️\n…\n🟩🟩🟩🟩🟩🎉\n⭐🧭📍\nhttps://worldle.teuteuf.fr`
    // Same Wordle-style grid as Tradle (rows carry a trailing direction arrow /
    // 🎉, plus an optional bonus-star line) — collapse it the same way.
    formatShareBody(raw) {
      return greensSparkline(raw, /worldle/i);
    },
  },
  {
    key: "tradle",
    title: "Tradle",
    canonicalUrl: "https://tradle.net",
    catalog: true,
    scoreDirection: "asc",
    category: "geography",
    // "#Tradle #1547 1/6" → 1 (guess count out of 6; lower is better)
    spec: { rules: [{ kind: "capture", pattern: "Tradle\\s*#?\\d+\\s+(\\d+)/6" }] },
    // Tradle now lives at tradle.net; oec.world kept for legacy bookmarks.
    identifyPatterns: [/\btradle\b/i],
    identifyUrlPatterns: [/tradle\.net/i, /oec\.world.*tradle/i],
    shareTextPatterns: [/#?\bTradle\b\s*#?\d+/i, /\btradle\.net\b/i, /\boec\.world\/.+\/tradle\b/i],
    // Shape: `#Tradle #1548 6/6\n🟩🟩⬜⬜⬜\n🟩🟩🟩⬜⬜\n…\n🟩🟩🟩🟩🟩\nhttps://tradle.net/`
    // Six grid lines collapse to `🟩 2·3·4·4·4·5 6/6` (see greensSparkline).
    formatShareBody(raw) {
      return greensSparkline(raw, /tradle/i);
    },
  },
  {
    key: "geosports",
    title: "GeoSports",
    canonicalUrl: "https://www.geosports.app",
    catalog: true,
    scoreDirection: "desc",
    category: "sports",
    // "711 / 1,000" → 711 (points scored; higher is better). Commas are
    // stripped by the capture rule before Number().
    spec: { rules: [{ kind: "capture", pattern: "([\\d,]+)\\s*/\\s*[\\d,]+" }] },
    identifyPatterns: [/\bgeosports\b/i],
    identifyUrlPatterns: [/geosports\.app/i],
    shareTextPatterns: [/\bgeosports\b/i, /geosports\.app/i],
    // Shape: `GeoSports — Daily sports geography game\nGeoSports · June 11th\n🟡🟡🔴🟡🟢\n711 / 1,000\nwww.geosports.app`
    // Keep the emoji grid row and the "N / 1,000" score line; drop the header
    // lines and the URL (already stripped).
    formatShareBody(raw) {
      const lines = nonEmptyLines(stripUrlSubstrings(raw));
      const grid = lines.find(isGridOnlyLine);
      const score = lines.find((l) => /[\d,]+\s*\/\s*[\d,]+/.test(l));
      if (!grid || !score) return null;
      return `${grid}\n${score}`;
    },
  },
  {
    key: "ethnoguessr",
    title: "EthnoGuessr",
    canonicalUrl: "https://hbd.gg/play",
    // Detection + display only (no seed row). The daily share leads with the
    // headline score, so the backend's first-number parser already lands on it
    // — what was missing was a clean display, which `formatShareBody` provides.
    catalog: false,
    scoreDirection: "desc",
    category: "geography",
    spec: null,
    identifyPatterns: [/\bethnoguessr\b/i],
    identifyUrlPatterns: [/\bhbd\.gg\b/i],
    shareTextPatterns: [
      /\bethnoguessr\b/i,
      /\bhbd\.gg\b/i,
      /average of\s*[\d,]+\s*over\s*\d+\s*rounds/i,
    ],
    // Shape: `I scored an average of 3197 over 10 rounds in today's EthnoGuessr!
    // Can you beat my score of 5000 points on round 2? Play now at https://hbd.gg/play/…`
    // The headline score is the average over the 10 rounds; the "5000 points on
    // round 2" is a per-round brag. Show just that average number, nothing else.
    formatShareBody(raw) {
      const avg = raw.match(/average of\s*([\d,]+)/i)?.[1];
      return avg ? avg.replace(/,/g, "") : null;
    },
  },
  {
    key: "framed",
    title: "Framed",
    canonicalUrl: "https://framed.wtf",
    catalog: true,
    scoreDirection: "asc",
    category: "music-movies",
    // Shape: `Framed #1234\n🎥 🟥 🟥 🟩 ⬛ ⬛ ⬛` — the guess count is the
    // position of 🟩 among the squares (🟥 wrong guesses before it, ⬛/⬜
    // unused after); no 🟩 = a loss = no numeric score. The old regex grabbed
    // the puzzle number, which is identical for everyone that day and tied the
    // whole board — same bug Daily Tens had before `count`.
    spec: { rules: [{ kind: "tokenPosition", token: "🟩", among: ["🟥", "⬛", "⬜"] }] },
    identifyPatterns: [/\bframed\b/i],
    identifyUrlPatterns: [/framed\.wtf/i],
    shareTextPatterns: [/\bFramed\s*#\d+/i, /\bframed\.wtf\b/i],
  },
  {
    key: "heardle",
    title: "Heardle",
    canonicalUrl: "https://www.heardle.app",
    catalog: false,
    scoreDirection: "asc",
    category: "music-movies",
    spec: null,
    identifyPatterns: [/\bheardle\b/i],
    identifyUrlPatterns: [/heardle\.app/i, /heardle\.glitch\.me/i],
    shareTextPatterns: [/#Heardle\b\s*#?\d+/i, /\bheardle\.app\b/i, /\bheardle\.glitch\.me\b/i],
  },
  {
    key: "connections",
    title: "Connections",
    canonicalUrl: "https://www.nytimes.com/games/connections",
    catalog: true,
    scoreDirection: "asc",
    category: "words",
    // The share is one line of four color squares per guess; a perfect game is
    // 4 rows, each mistake adds one (max 7). Count the guess rows; no grid at
    // all = no result.
    spec: { rules: [{ kind: "countLines", pattern: "^[🟨🟩🟦🟪]{4}$" }] },
    identifyPatterns: [/\bconnections\b/i],
    identifyUrlPatterns: [/nytimes\.com\/games\/connections/i],
    shareTextPatterns: [
      // The official NYT share starts with "Connections\nPuzzle #<n>".
      /\bConnections\b[\s\S]{0,40}Puzzle\s*#?\d+/i,
      /nytimes\.com\/games\/connections/i,
    ],
    // Drop the "Connections" / "Puzzle #N" header lines; the grid speaks for
    // itself under the game-title bullet.
    formatShareBody(raw) {
      const lines = nonEmptyLines(stripUrlSubstrings(raw)).filter(
        (l) => !/^Connections$/i.test(l) && !/^Puzzle\s*#?\d+$/i.test(l),
      );
      return lines.length ? lines.join("\n") : null;
    },
  },
  {
    key: "strands",
    title: "Strands",
    canonicalUrl: "https://www.nytimes.com/games/strands",
    catalog: true,
    scoreDirection: "asc",
    category: "words",
    // The share grid is 🔵 (found word) / 🟡 (spangram) / 💡 (hint used);
    // score = hints used, 0 is a perfect game. `within` keeps a gridless
    // share at null while a hint-free grid still scores a legitimate 0.
    spec: { rules: [{ kind: "count", token: "💡", within: "[💡🔵🟡]" }] },
    identifyPatterns: [/\bstrands\b/i],
    identifyUrlPatterns: [/nytimes\.com\/games\/strands/i],
    shareTextPatterns: [
      /\bStrands\s*#\d+/i,
      // Share blocks always start with "Strands #N\n"Today's theme""
      /\bStrands\b[\s\S]{0,40}Today.?s theme/i,
      /nytimes\.com\/games\/strands/i,
    ],
  },
  {
    key: "nyt-mini",
    title: "NYT Mini",
    canonicalUrl: "https://www.nytimes.com/crosswords/game/mini",
    catalog: true,
    scoreDirection: "asc",
    scoreUnit: "seconds",
    // A crossword: a word game, beside Minute Cryptic.
    category: "words",
    // "I solved the 5/20/2026 New York Times Mini Crossword in 0:16!" → 16
    // seconds. The date is a fraction-shaped trap for naive number parsing —
    // the duration rule only reads `m:ss`.
    spec: { rules: [{ kind: "duration" }] },
    identifyPatterns: [/\bmini\s*crossword\b/i, /\bnyt\s*mini\b/i, /\bthe mini\b/i],
    identifyUrlPatterns: [/nytimes\.com\/(?:badges|crosswords\/game)\/mini/i],
    shareTextPatterns: [
      /nytimes\.com\/(?:badges|crosswords\/game)\/mini/i,
      /\bThe Mini\b[\s\S]{0,40}\d+:\d{2}/i,
      /\bMini Crossword\b[\s\S]{0,20}\d+:\d{2}/i,
    ],
    // Shape: `I solved the 5/20/2026 New York Times Mini Crossword in 0:16!`
    // No grid — render the `M:SS` solve time as keycap-emoji digits so the
    // bullet has a visual analogue to the grids the other games emit.
    formatShareBody(raw) {
      const time = stripUrlSubstrings(raw).match(/\b\d+:\d{2}\b/)?.[0];
      return time ? toKeycapDigits(time) : null;
    },
  },
  {
    key: "spelling-bee",
    title: "Spelling Bee",
    canonicalUrl: "https://www.nytimes.com/puzzles/spelling-bee",
    catalog: true,
    scoreDirection: "desc",
    category: "words",
    // The NYT share is rank-based ("I just hit Genius on Spelling Bee."); map
    // the rank word to its ordinal so the board can order players.
    spec: {
      rules: [
        {
          kind: "wordMap",
          pattern: "(?:hit|reached|got to|made it to)\\s+([A-Za-z ]{2,20}?)\\s+on",
          map: {
            beginner: 1,
            "good start": 2,
            "moving up": 3,
            good: 4,
            solid: 5,
            nice: 6,
            great: 7,
            amazing: 8,
            genius: 9,
            "queen bee": 10,
          },
        },
      ],
    },
    identifyPatterns: [/\bspelling\s*bee\b/i],
    identifyUrlPatterns: [/nytimes\.com\/puzzles\/spelling-bee/i],
    shareTextPatterns: [
      /\bSpelling Bee\b/i,
      /nytimes\.com\/puzzles\/spelling-bee/i,
      // The NYT Spelling Bee share is "I just hit <rank> on Spelling Bee."
      /\bhit\s+\w+\s+on\s+Spelling Bee\b/i,
    ],
  },
  {
    key: "wordle",
    title: "Wordle",
    canonicalUrl: "https://www.nytimes.com/games/wordle",
    catalog: true,
    scoreDirection: "asc",
    category: "words",
    // "Wordle 1,127 3/6" → 3 (guess count out of 6; lower is better). The
    // [\d,] swallows the puzzle number's thousands separator without
    // capturing it.
    spec: { rules: [{ kind: "capture", pattern: "Wordle\\s+[\\d,]+\\s+(\\d+)/6" }] },
    identifyPatterns: [/\bwordle\b/i],
    identifyUrlPatterns: [/nytimes\.com\/games\/wordle/i],
    // Keep this entry last — "Wordle" is short and could appear as a substring
    // elsewhere; require the number-of-guesses suffix to be safe.
    shareTextPatterns: [/\bWordle\b\s+[\d,]+\s+[\dX]\/6/i, /nytimes\.com\/games\/wordle/i],
  },
];

/** Registry entries seeded into the global `games` catalog (game_key set). */
export const CATALOG_GAME_DEFINITIONS: GameDefinition[] = GAME_REGISTRY.filter((g) => g.catalog);

const BY_KEY = new Map(GAME_REGISTRY.map((g) => [g.key as string, g]));

/** Look up a registry entry by its stable key (e.g. a games.game_key value). */
export function gameDefinitionForKey(key: string | null | undefined): GameDefinition | null {
  if (!key) return null;
  return BY_KEY.get(key) ?? null;
}

/**
 * The catalog section for a `games.game_key` value. Unknown / user-added
 * games (null key, or a key the registry dropped) fall into `other`.
 */
export function gameCategoryForKey(key: string | null | undefined): GameCategory {
  return gameDefinitionForKey(key)?.category ?? "other";
}

// ---------------------------------------------------------------------------
// Official catalog
// ---------------------------------------------------------------------------

/**
 * A user-added game (no registry entry) an operator has reviewed and listed
 * in the official catalog — HighScore's "Catalog" tab, visible to everyone.
 * Keyed by the `games.normalized_url` dedup key (see `normalizeGameUrl`).
 */
export interface OfficialCatalogEntry {
  normalizedUrl: string;
  /** Display title at review time (the DB row's title is what ships). */
  title: string;
  category: GameCategory;
}

/**
 * Addresses a human reviewed and kept as their own game, though they look like
 * a duplicate of another (same site, or same name). The daily audit stops
 * listing them as possible duplicates. A real duplicate goes in
 * `GAME_URL_ALIASES` instead (`@workshop/shared/games`). See
 * docs/catalog-ops-runbook.md → "Duplicate games".
 */
export const REVIEWED_SEPARATE_GAMES: ReadonlyArray<string> = [
  "geozee.earth/cities", // the world-cities edition of Geozee, its own daily puzzle
  "geozee.earth/usa", // the US-only edition of Geozee
  "globle-capitals.com", // Globle's capital-city edition, its own daily answer
  "redactle.net/fr", // the French edition, its own puzzle
  "spotle.io/unshuffle", // a different Spotle game
];

/**
 * Operator-curated extras beyond the registry. **Every entry here was
 * reviewed by a human** — the Catalog tab is the one place a user-added game
 * reaches people outside the adder's friend graph, so this list is the
 * content gate. The daily `catalog-audit` Niteshift automation proposes
 * entries (games with players that aren't listed) in a PR; a human merges.
 * An entry must have a parser AND a formatter on its prod `games` row — an
 * untaught game stays out until someone teaches it. See
 * `docs/catalog-ops-runbook.md`. Keep sorted by title.
 */
export const OFFICIAL_CATALOG_EXTRAS: OfficialCatalogEntry[] = [
  { normalizedUrl: "amountle.dev", title: "Amountle", category: "puzzles" },
  { normalizedUrl: "angledle.com", title: "Angledle", category: "puzzles" },
  { normalizedUrl: "anythinggrid.com", title: "Anything Grid", category: "trivia" },
  { normalizedUrl: "nga.gov/artle", title: "Artle", category: "trivia" },
  { normalizedUrl: "bandle.app", title: "Bandle", category: "music-movies" },
  { normalizedUrl: "canucklegame.ca", title: "Canuckle", category: "words" },
  { normalizedUrl: "catfishing.net", title: "Catfishing", category: "trivia" },
  { normalizedUrl: "chainle.io", title: "Chainle", category: "words" },
  { normalizedUrl: "chainle.org", title: "Chainle.org", category: "words" },
  { normalizedUrl: "city2city.goldfishwatercooler.com", title: "City2City", category: "geography" },
  { normalizedUrl: "cliffle.net", title: "Cliffle", category: "trivia" },
  { normalizedUrl: "cosmillion.com", title: "Cosmillion", category: "trivia" },
  { normalizedUrl: "costcodle.com", title: "COSTCODLE", category: "trivia" },
  { normalizedUrl: "cppdle.com", title: "Cppdle", category: "trivia" },
  { normalizedUrl: "blamenick.com/crease", title: "Crease", category: "puzzles" },
  { normalizedUrl: "lnkd.in/crossclimb", title: "Crossclimb", category: "words" },
  { normalizedUrl: "crowdict.com", title: "Crowdict", category: "trivia" },
  { normalizedUrl: "geodle.me/daily", title: "Daily Geodle", category: "geography" },
  { normalizedUrl: "dartle.net", title: "Dartle", category: "trivia" },
  { normalizedUrl: "qbdimes.io", title: "Dimes", category: "sports" },
  { normalizedUrl: "drawtheplot.com", title: "Draw the Plot", category: "trivia" },
  { normalizedUrl: "hbd.gg/play", title: "EthnoGuessr", category: "geography" },
  { normalizedUrl: "farflung.game", title: "Farflung", category: "geography" },
  { normalizedUrl: "fermi.gg", title: "Fermi", category: "puzzles" },
  { normalizedUrl: "flagle.io", title: "Flagle", category: "geography" },
  { normalizedUrl: "geogridgame.com", title: "GeoGrid", category: "geography" },
  { normalizedUrl: "geohistory.gg", title: "GeoHistory", category: "geography" },
  { normalizedUrl: "geozee.earth", title: "Geozee", category: "geography" },
  { normalizedUrl: "geozee.earth/cities", title: "Geozee Cities", category: "geography" },
  { normalizedUrl: "geozee.earth/usa", title: "Geozee USA", category: "geography" },
  { normalizedUrl: "gerrymandle.com", title: "Gerrymandle", category: "puzzles" },
  { normalizedUrl: "globle-capitals.com", title: "Globle Capitals", category: "geography" },
  { normalizedUrl: "goatle.io", title: "Goatle", category: "trivia" },
  { normalizedUrl: "headcountgame.com", title: "Headcount", category: "trivia" },
  {
    normalizedUrl: "hitoriconquest.com/weekly18x18",
    title: "Hitori Conquest Weekly",
    category: "puzzles",
  },
  { normalizedUrl: "hookeddailygame.com", title: "Hooked", category: "trivia" },
  { normalizedUrl: "howsurequiz.com", title: "How Sure?", category: "trivia" },
  { normalizedUrl: "kabloom.io/play/daily", title: "Kabloom", category: "trivia" },
  { normalizedUrl: "krillion.io", title: "Krillion", category: "trivia" },
  { normalizedUrl: "wordle.louan.me", title: "Le Mot", category: "words" },
  { normalizedUrl: "linxicon.com", title: "Linxicon", category: "words" },
  { normalizedUrl: "thegravityreport.com/longshot", title: "Long Shot", category: "sports" },
  { normalizedUrl: "longshots.app", title: "LONGSHOTS", category: "sports" },
  { normalizedUrl: "lnkd.in/minisudoku", title: "Mini Sudoku", category: "puzzles" },
  { normalizedUrl: "minutecryptic.com", title: "Minute Cryptic", category: "words" },
  { normalizedUrl: "moonshotdailygame.com", title: "Moonshot", category: "trivia" },
  { normalizedUrl: "newyorkcillion.com", title: "Newyorkcillion", category: "trivia" },
  { normalizedUrl: "playdaily.org/noillirk", title: "Noillirk", category: "trivia" },
  { normalizedUrl: "wafflegame.net/numberwaffle", title: "Number Waffle", category: "puzzles" },
  { normalizedUrl: "orbitdailygame.com", title: "ORBIT", category: "geography" },
  { normalizedUrl: "paintingguessr.com", title: "PaintingGuessr", category: "trivia" },
  { normalizedUrl: "lnkd.in/patches", title: "Patches", category: "puzzles" },
  { normalizedUrl: "peakle.net", title: "Peakle", category: "trivia" },
  { normalizedUrl: "perceptle.com", title: "Perceptle", category: "puzzles" },
  { normalizedUrl: "lnkd.in/pinpoint", title: "Pinpoint", category: "words" },
  { normalizedUrl: "playplain.app", title: "Plain", category: "trivia" },
  { normalizedUrl: "pokedle.com/classic", title: "Pokedle", category: "trivia" },
  { normalizedUrl: "polygonle.com", title: "Polygonle", category: "words" },
  { normalizedUrl: "geographido.com/popuhunt", title: "Popuhunt", category: "geography" },
  { normalizedUrl: "proddown.io", title: "PRODDOWN", category: "puzzles" },
  { normalizedUrl: "lnkd.in/queens", title: "Queens", category: "puzzles" },
  { normalizedUrl: "redactle.net", title: "Redactle", category: "words" },
  { normalizedUrl: "redactle.net/fr", title: "Redactle (French)", category: "words" },
  { normalizedUrl: "rockillion.io", title: "Rockillion", category: "trivia" },
  { normalizedUrl: "playseldom.com", title: "Seldom", category: "trivia" },
  { normalizedUrl: "semantle.com", title: "Semantle", category: "words" },
  { normalizedUrl: "magnitudle.com/size-it-up", title: "Size It Up", category: "puzzles" },
  { normalizedUrl: "dailysortie.com", title: "Sortie!", category: "trivia" },
  { normalizedUrl: "spotle.io", title: "Spotle", category: "music-movies" },
  { normalizedUrl: "spotle.movie", title: "Spotle Movies", category: "music-movies" },
  { normalizedUrl: "spotle.io/unshuffle", title: "Spotle Unshuffle", category: "music-movies" },
  { normalizedUrl: "lnkd.in/sumbreak", title: "Sumbreak", category: "puzzles" },
  { normalizedUrl: "lnkd.in/tango", title: "Tango", category: "puzzles" },
  { normalizedUrl: "termo.pt", title: "TERMO", category: "words" },
  { normalizedUrl: "term.ooo", title: "Termo (Brazil)", category: "words" },
  { normalizedUrl: "britannica.com/games/loop", title: "The Loop", category: "puzzles" },
  { normalizedUrl: "t30.teuteuf.fr", title: "Thursday Thirty", category: "geography" },
  { normalizedUrl: "timeguessr.com", title: "TimeGuessr", category: "geography" },
  { normalizedUrl: "gamefinity.io/game/uncommet", title: "Uncommet", category: "trivia" },
  { normalizedUrl: "wafflegame.net/daily", title: "Waffle", category: "words" },
  { normalizedUrl: "lnkd.in/wend", title: "Wend", category: "words" },
  { normalizedUrl: "wordgrid.clevergoat.com", title: "Word Grid", category: "words" },
  { normalizedUrl: "geographido.com/yearth", title: "Yearth 2.0", category: "geography" },
  { normalizedUrl: "playzebra.io", title: "Zebra", category: "trivia" },
  { normalizedUrl: "lnkd.in/zip", title: "Zip", category: "puzzles" },
];

/**
 * Game types for games that are NOT in the official catalog, keyed by
 * `games.normalized_url`. The "Friends only" view of Add a game shows every
 * game a friend plays, listed or not, grouped by type; without an entry here
 * an unlisted game falls into "Other". **Categorizing is not listing**: an
 * entry here never puts a game in the catalog (`isOfficiallyListed` ignores
 * this map). Reviewed by a human against the game's page (2026-11-24 audit).
 * When a game is listed, move it to `OFFICIAL_CATALOG_EXTRAS` (a URL may not
 * be in both). Unknown and unreviewed games stay `other`. Keep sorted by URL.
 */
export const UNLISTED_GAME_CATEGORIES: Readonly<Record<string, GameCategory>> = {
  "alldle.net/game/dartle": "trivia", // Dartle: name answers that sum to 100
  "alldle.net/game/krillion-but-endless": "trivia",
  "bandle.app/menu": "music-movies",
  "geoslice.net": "geography",
  "originle.io": "geography", // guess a person's country
  "percentle.gg": "trivia", // guess seven percentages
  "puzzmo.com/play/circuits/ocq0ne2396/share": "words", // Puzzmo Circuits (word chain)
  "whosmorefamous.com/play/daily/2026-11-06": "trivia",
  "wonderhop.io/en": "trivia", // survey trivia: most common / rarest answer
  "wordle.com": "words",
};

/**
 * Games the daily catalog audit researched and decided NOT to list, keyed by
 * `games.normalized_url`, with the reason. The audit leaves them out of its
 * candidates, so a decided game never comes back as daily noise. Not a block:
 * the game still works for the people who added it, and its type (if any)
 * still comes from `UNLISTED_GAME_CATEGORIES`. Reasons are short and factual
 * ("not a daily game", "a share link, not the game's address", "duplicate of
 * x.com, alias pending"). A URL may not also be in `OFFICIAL_CATALOG_EXTRAS`.
 * Remove an entry to have the audit look at the game again. Keep sorted by URL.
 */
export const DECLINED_CATALOG_GAMES: Readonly<Record<string, string>> = {
  "alldle.net/game/krillion-but-endless":
    "an unlimited-play copy of Krillion on an aggregator, not a daily game; no score ever posted (Dec 2026)",
  "dailymail.com/games/game/index.html":
    "Daily Mail's shared game page: the address names no game, so one board would mix every Daily Mail puzzle (Dec 2026)",
  "geoslice.net":
    "three daily modes (Halves, Thirds, Quarters), each its own share out of 300, on one address: one board would mix them; no score ever posted (Dec 2026)",
  "originle.io":
    "on hiatus: its 31 daily puzzles ran out on 4 Nov 2026 and only the archive plays; look again if it returns (Dec 2026)",
  "play.intobridge.com/daily-tournament/6b0268e442175f2e1da91b32":
    "a link to one bridge tournament, not a daily game's address; pastes are bare +25 / +30 (Dec 2026)",
  "puzzmo.com/play/circuits/ocq0ne2396/share":
    "a share link to one Puzzmo Circuits puzzle, not the game's address; no score ever posted (Dec 2026)",
  "whosmorefamous.com/play/daily/2026-11-06":
    "one day's page (6 Nov 2026), not the game's address: whosmorefamous.com can be listed when someone adds it; no score ever posted (Dec 2026)",
  "wonderhop.io/en": "shares an image, not text: no score to read (Dec 2026)",
};

const DECLINED_BY_URL = new Map(Object.entries(DECLINED_CATALOG_GAMES));

/** Why the audit no longer proposes this game, or null if it is still undecided. */
export function catalogDeclineReason(normalizedUrl: string): string | null {
  return DECLINED_BY_URL.get(normalizedUrl) ?? null;
}

const EXTRAS_BY_URL = new Map(OFFICIAL_CATALOG_EXTRAS.map((e) => [e.normalizedUrl, e]));
// A Map, so a URL like "constructor" can't read an Object.prototype member.
const UNLISTED_CATEGORY_BY_URL = new Map(Object.entries(UNLISTED_GAME_CATEGORIES));

export interface CatalogIdentity {
  gameKey: string | null;
  normalizedUrl: string;
}

/** Listed in the official catalog: a catalog registry game or a reviewed extra. */
export function isOfficiallyListed(game: CatalogIdentity): boolean {
  const def = gameDefinitionForKey(game.gameKey);
  if (def) return def.catalog;
  return EXTRAS_BY_URL.has(game.normalizedUrl);
}

/**
 * Catalog section for a game row: registry category, else the extra's, else
 * the reviewed `UNLISTED_GAME_CATEGORIES` entry, else `other`.
 */
export function gameCategoryFor(game: CatalogIdentity): GameCategory {
  const def = gameDefinitionForKey(game.gameKey);
  if (def) return def.category;
  return (
    EXTRAS_BY_URL.get(game.normalizedUrl)?.category ??
    UNLISTED_CATEGORY_BY_URL.get(game.normalizedUrl) ??
    "other"
  );
}

/** Display label for a category key. */
export function gameCategoryLabel(category: GameCategory): string {
  return GAME_CATEGORIES.find((c) => c.key === category)?.label ?? "Other";
}

/** The label share-detection UI shows for a game. */
export function gameLabelFor(def: GameDefinition): string {
  return def.gameLabel ?? def.title;
}

/**
 * Identify a known game from identity text (item/game title, url, siteName,
 * sourceId, …). Conservative: at least one `identifyPattern` must match.
 * `catalogOnly` restricts to catalog entries — the backend's self-heal path
 * uses it so detection-only games (Heardle) stay unmapped, like today.
 */
export function identifyGame(
  values: ReadonlyArray<string | null | undefined>,
  opts: { catalogOnly?: boolean } = {},
): GameDefinition | null {
  const haystack = values.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  if (haystack.length === 0) return null;
  for (const def of GAME_REGISTRY) {
    if (opts.catalogOnly && !def.catalog) continue;
    for (const pattern of [...def.identifyPatterns, ...def.identifyUrlPatterns]) {
      if (haystack.some((h) => pattern.test(h))) return def;
    }
  }
  return null;
}

/**
 * Identify a game from a URL alone, using only host/path patterns. The bare
 * name patterns are skipped on purpose: a third-party host that merely contains
 * a game's name (wordle.louan.me is Le Mot, connections.swellgarfo.com is a
 * Connections clone) must not collapse onto the official game.
 */
export function identifyGameByUrl(
  url: string | null | undefined,
  opts: { catalogOnly?: boolean } = {},
): GameDefinition | null {
  if (typeof url !== "string" || url.trim().length === 0) return null;
  for (const def of GAME_REGISTRY) {
    if (opts.catalogOnly && !def.catalog) continue;
    if (def.identifyUrlPatterns.some((pattern) => pattern.test(url))) return def;
  }
  return null;
}

/** Identify a game from a pasted share text. Registry order = priority. */
export function matchShareText(text: string): GameDefinition | null {
  for (const def of GAME_REGISTRY) {
    if (def.shareTextPatterns.some((re) => re.test(text))) return def;
  }
  return null;
}
