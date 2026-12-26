// Catalog ops audit — the read-only report behind the daily `catalog-audit`
// Niteshift automation (docs/catalog-ops-runbook.md). Three questions:
//
//   1. Candidates: which games have at least one player but aren't in the
//      official catalog (`isOfficiallyListed`)? Each comes with a suggested
//      game type and a content flag so the operator's review is a yes/no
//      plus a category, not research. The automation turns these into a PR
//      against `OFFICIAL_CATALOG_EXTRAS`; a human merges — never this code.
//      Only a candidate with a parser AND a formatter is proposed: a catalog
//      game must read and render scores from the first paste (operator rule,
//      2026-11-03). The rest are reported as "not ready" until taught.
//   2. Health of what's listed: parsers (stored code, 30-day unread rate,
//      open pick conflicts) and formatters (stored code), so a listed game
//      that reads scores badly gets fixed instead of quietly ranking nobody.
//   3. Stale extras: listed URLs with no `games` row at all (a typo, or a
//      row that was merged away) — dead entries to prune.
//   4. Possible duplicates: played games that look like one game stored under
//      two addresses (same site with a longer path, or the same name), and
//      rows whose address now has an alias but were never merged. Listed for
//      a human; never aliased or merged by the automation.
//   5. Declined: games a past audit researched and decided not to list
//      (`DECLINED_CATALOG_GAMES`). They are counted, never re-proposed.
//
// The script adds a sixth: how our listed games compare with Listdle
// (`listdle.ts`), from `listedGames`.
//
// Pure SQL reads via drizzle; the script wrapper uses a read-only transaction.

import {
  catalogDeclineReason,
  GAME_CATEGORIES,
  type GameCategory,
  gameCategoryFor,
  gameDefinitionForKey,
  isOfficiallyListed,
  OFFICIAL_CATALOG_EXTRAS,
  REVIEWED_SEPARATE_GAMES,
  UNLISTED_GAME_CATEGORIES,
} from "@workshop/shared/gameRegistry";
import { normalizeGameUrl } from "@workshop/shared/games";
import { asc, desc, eq, gte, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { gameScores, games, userGames } from "../db/schema.js";
import { containsObjectionableContent } from "./contentFilter.js";
import { toIsoString } from "./dates.js";
import { cleanGameTitle, titleLooksLikeTagline } from "./gameCatalog.js";
import type { ListedGame } from "./listdle.js";
import type { DbClient } from "./sql.js";

const AUDIT_WINDOW_DAYS = 30;
/** A listed game whose last-30-day scores read worse than this is flagged. */
const UNREAD_RATE_THRESHOLD = 0.2;

interface CatalogCandidate {
  gameId: string;
  title: string;
  url: string;
  normalizedUrl: string;
  playerCount: number;
  /** Scores posted in the window — demand, not just "someone added it". */
  scoresInWindow: number;
  hasParser: boolean;
  hasFormatter: boolean;
  suggestedCategory: GameCategory;
  /** True when `suggestedCategory` comes from a reviewed registry entry, not the keyword guess. */
  typeReviewed: boolean;
  /**
   * `objectionable-title`: the title/url trips the content filter — do not
   * list; consider `admin:eject`. `tagline-title`: the stored title reads
   * like a page tagline ("Krillion · the daily dive"); `suggestedTitle` is
   * what `cleanGameTitle` makes of it — rename the row before listing.
   * `no-parser`: scores for it are unread until someone teaches it.
   * `no-formatter`: rows show raw share text. Either of the two keeps a
   * candidate out of the proposed extras (`isCatalogReady`).
   * `single-player`: only one person has it.
   */
  flags: string[];
  /** Set with `tagline-title`: the cleaned name to `UPDATE games SET title` to. */
  suggestedTitle?: string;
}

interface ListedGameHealth {
  gameId: string;
  title: string;
  gameKey: string | null;
  category: GameCategory;
  playerCount: number;
  scoresInWindow: number;
  unreadInWindow: number;
  hasParser: boolean;
  hasFormatter: boolean;
  parseConflictAt: string | null;
  /** Empty = healthy. Only unhealthy games are reported. */
  issues: string[];
}

interface PlayedGame {
  normalizedUrl: string;
  title: string;
  playerCount: number;
}

interface PossibleDuplicate {
  /** `same-site`: one address is the other plus a path. `same-name`: equal titles. `alias-not-merged`: an alias points `games[0]` at `games[1]`, but the rows are still separate. */
  reason: "same-site" | "same-name" | "alias-not-merged";
  games: [PlayedGame, PlayedGame];
}

interface CatalogAuditReport {
  generatedAt: string;
  windowDays: number;
  totals: {
    gamesWithPlayers: number;
    listed: number;
    candidates: number;
    unhealthyListed: number;
    staleExtras: number;
    possibleDuplicates: number;
    declined: number;
  };
  candidates: CatalogCandidate[];
  /** Played, unlisted games a past audit decided not to list (`DECLINED_CATALOG_GAMES`). */
  declined: { normalizedUrl: string; title: string; playerCount: number; reason: string }[];
  unhealthy: ListedGameHealth[];
  /** Every listed game, most players first. */
  listedGames: ListedGame[];
  staleExtras: { normalizedUrl: string; title: string }[];
  possibleDuplicates: PossibleDuplicate[];
}

const nameKey = (title: string) => title.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Played games that may be one game under two addresses. A pair is listed
 * when one address is the other plus a path (`bandle.app` and
 * `bandle.app/menu`) or both have the same name (`dartle.net` and
 * `alldle.net/game/dartle`), unless a human kept either as its own game
 * (`REVIEWED_SEPARATE_GAMES`). A row whose address now normalizes elsewhere
 * has an alias but was never merged.
 */
export function findPossibleDuplicates(played: ReadonlyArray<PlayedGame>): PossibleDuplicate[] {
  const out: PossibleDuplicate[] = [];
  const byUrl = new Map(played.map((g) => [g.normalizedUrl, g]));
  const aliased = new Set<string>();
  for (const g of played) {
    const key = normalizeGameUrl(g.normalizedUrl);
    if (key && key !== g.normalizedUrl) {
      aliased.add(g.normalizedUrl);
      const main = byUrl.get(key) ?? { normalizedUrl: key, title: "(no row yet)", playerCount: 0 };
      out.push({ reason: "alias-not-merged", games: [g, main] });
    }
  }
  const reviewed = new Set(REVIEWED_SEPARATE_GAMES);
  const open = played.filter(
    (g) => !reviewed.has(g.normalizedUrl) && !aliased.has(g.normalizedUrl),
  );
  for (const [i, a] of open.entries()) {
    for (const b of open.slice(i + 1)) {
      const sameSite =
        b.normalizedUrl.startsWith(`${a.normalizedUrl}/`) ||
        a.normalizedUrl.startsWith(`${b.normalizedUrl}/`);
      const sameName = nameKey(a.title) !== "" && nameKey(a.title) === nameKey(b.title);
      if (!sameSite && !sameName) continue;
      const pair: [PlayedGame, PlayedGame] = a.playerCount >= b.playerCount ? [a, b] : [b, a];
      out.push({ reason: sameSite ? "same-site" : "same-name", games: pair });
    }
  }
  return out;
}

// Checked in order: a specific signal ("heard", "globe") beats the loose
// "…dle" word-game catch-all at the end.
const CATEGORY_HINTS: { category: GameCategory; pattern: RegExp }[] = [
  {
    category: "sports",
    pattern:
      /sport|football|soccer|basketball|baseball|hockey|golf|tennis|cricket|rugby|\b(?:nba|nfl|mlb|nhl|f1|qb)\b|olymp|athlet|quarterback|stadium/i,
  },
  {
    category: "music-movies",
    pattern: /music|song|heard|movie|film|frame|actor|cinema|album|band|\btv\b|show/i,
  },
  {
    category: "geography",
    pattern: /geo|glob|world|map|countr|capital|flag|travel|cit(?:y|ies)|earth|where|atlas/i,
  },
  {
    category: "puzzles",
    pattern: /sudoku|number|math|logic|puzzle|mini|chess|nerdle|digit|grid/i,
  },
  { category: "trivia", pattern: /trivia|quiz|guess|fact|histor|\bwho\b|\bwhat\b|tens/i },
  {
    category: "words",
    pattern: /word|letter|spell|anagram|cross|vocab|lexi|dle\b|square/i,
  },
];

/** Keyword guess at a candidate's game type — a starting point for the operator, never authoritative. */
/** A game may be listed only once it can both read (parser) and render (formatter) a score. */
function isCatalogReady(game: { hasParser: boolean; hasFormatter: boolean }): boolean {
  return game.hasParser && game.hasFormatter;
}

/** Candidates the automation proposes for `OFFICIAL_CATALOG_EXTRAS`: clean title, parser + formatter. */
function proposableCandidates(report: CatalogAuditReport): CatalogCandidate[] {
  return report.candidates.filter(
    (c) => !c.flags.includes("objectionable-title") && isCatalogReady(c),
  );
}

/**
 * The type the app already shows for an unlisted game (a reviewed
 * `UNLISTED_GAME_CATEGORIES` entry, or a detection-only registry game's), else
 * the keyword guess.
 */
function reviewedOrGuessedCategory(g: {
  gameKey: string | null;
  normalizedUrl: string;
  title: string;
  url: string;
}): GameCategory {
  const reviewed = gameCategoryFor(g);
  return reviewed !== "other" ? reviewed : suggestCategory(g.title, g.url);
}

export function suggestCategory(title: string, url: string): GameCategory {
  const haystack = `${title} ${url}`;
  for (const { category, pattern } of CATEGORY_HINTS) {
    if (pattern.test(haystack)) return category;
  }
  return "other";
}

export async function runCatalogAudit(
  now: Date = new Date(),
  db: DbClient = getDb(),
): Promise<CatalogAuditReport> {
  const since = new Date(now.getTime() - AUDIT_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const players = db
    .select({ gameId: userGames.gameId, n: sql<number>`count(*)::int`.as("players_n") })
    .from(userGames)
    .groupBy(userGames.gameId)
    .as("players");
  const scores = db
    .select({
      gameId: gameScores.gameId,
      total: sql<number>`count(*)::int`.as("scores_total"),
      unread: sql<number>`count(*) filter (where ${gameScores.parseStatus} = 'failed')::int`.as(
        "scores_unread",
      ),
    })
    .from(gameScores)
    .where(gte(gameScores.updatedAt, since))
    .groupBy(gameScores.gameId)
    .as("scores");

  const rows = await db
    .select({
      game: games,
      playerCount: sql<number>`coalesce(${players.n}, 0)`,
      scoresInWindow: sql<number>`coalesce(${scores.total}, 0)`,
      unreadInWindow: sql<number>`coalesce(${scores.unread}, 0)`,
    })
    .from(games)
    .leftJoin(players, eq(players.gameId, games.id))
    .leftJoin(scores, eq(scores.gameId, games.id))
    .orderBy(desc(sql`coalesce(${players.n}, 0)`), asc(games.title));

  const candidates: CatalogCandidate[] = [];
  const declined: CatalogAuditReport["declined"] = [];
  const unhealthy: ListedGameHealth[] = [];
  let gamesWithPlayers = 0;
  const listedGames: ListedGame[] = [];
  const seenUrls = new Set<string>();
  const played: PlayedGame[] = [];

  for (const r of rows) {
    const g = r.game;
    seenUrls.add(g.normalizedUrl);
    const hasParser = g.parseCode !== null;
    const hasFormatter = g.formatCode !== null;
    if (r.playerCount > 0) {
      gamesWithPlayers += 1;
      played.push({ normalizedUrl: g.normalizedUrl, title: g.title, playerCount: r.playerCount });
    }

    if (!isOfficiallyListed(g)) {
      if (r.playerCount === 0) continue;
      const declineReason = catalogDeclineReason(g.normalizedUrl);
      if (declineReason) {
        declined.push({
          normalizedUrl: g.normalizedUrl,
          title: g.title,
          playerCount: r.playerCount,
          reason: declineReason,
        });
        continue;
      }
      const flags: string[] = [];
      if (containsObjectionableContent(`${g.title} ${g.url}`)) flags.push("objectionable-title");
      const tagline = titleLooksLikeTagline(g.title);
      if (tagline) flags.push("tagline-title");
      if (!hasParser) flags.push("no-parser");
      if (!hasFormatter) flags.push("no-formatter");
      if (r.playerCount === 1) flags.push("single-player");
      const suggestedTitle = tagline ? cleanGameTitle(g.title) : null;
      candidates.push({
        gameId: g.id,
        title: g.title,
        url: g.url,
        normalizedUrl: g.normalizedUrl,
        playerCount: r.playerCount,
        scoresInWindow: r.scoresInWindow,
        hasParser,
        hasFormatter,
        suggestedCategory: reviewedOrGuessedCategory(g),
        typeReviewed:
          Object.hasOwn(UNLISTED_GAME_CATEGORIES, g.normalizedUrl) ||
          gameDefinitionForKey(g.gameKey) !== null,
        flags,
        ...(suggestedTitle && suggestedTitle !== g.title ? { suggestedTitle } : {}),
      });
      continue;
    }

    listedGames.push({
      title: g.title,
      normalizedUrl: g.normalizedUrl,
      gameKey: g.gameKey,
      category: gameCategoryFor(g),
    });
    const issues: string[] = [];
    // Registry games parse via code seeded from the registry; a listed extra
    // only parses once someone taught it.
    if (!hasParser) issues.push("no parser: every score is stored unread");
    if (!hasFormatter) issues.push("no formatter: rows show raw share text");
    // An extra is listed only by our say-so, so an untaught one comes out of
    // the catalog until it is taught. A registry game gets its code fixed.
    if (!isCatalogReady({ hasParser, hasFormatter }) && !gameDefinitionForKey(g.gameKey)?.catalog) {
      issues.push("not catalog-ready: remove from OFFICIAL_CATALOG_EXTRAS until it is taught");
    }
    if (g.parseConflictAt) issues.push("open parse conflict (two players' picks disagree)");
    if (titleLooksLikeTagline(g.title)) {
      const clean = cleanGameTitle(g.title);
      issues.push(
        `title reads like a tagline${clean && clean !== g.title ? ` — rename to "${clean}"` : ""}`,
      );
    }
    if (r.scoresInWindow >= 5 && r.unreadInWindow / r.scoresInWindow > UNREAD_RATE_THRESHOLD) {
      issues.push(
        `${r.unreadInWindow}/${r.scoresInWindow} scores unread in the last ${AUDIT_WINDOW_DAYS} days`,
      );
    }
    if (issues.length === 0) continue;
    unhealthy.push({
      gameId: g.id,
      title: g.title,
      gameKey: g.gameKey,
      category: gameCategoryFor(g),
      playerCount: r.playerCount,
      scoresInWindow: r.scoresInWindow,
      unreadInWindow: r.unreadInWindow,
      hasParser,
      hasFormatter,
      parseConflictAt: g.parseConflictAt ? toIsoString(g.parseConflictAt) : null,
      issues,
    });
  }

  const staleExtras = OFFICIAL_CATALOG_EXTRAS.filter((e) => !seenUrls.has(e.normalizedUrl)).map(
    (e) => ({ normalizedUrl: e.normalizedUrl, title: e.title }),
  );
  const possibleDuplicates = findPossibleDuplicates(played);

  return {
    generatedAt: now.toISOString(),
    windowDays: AUDIT_WINDOW_DAYS,
    totals: {
      gamesWithPlayers,
      listed: listedGames.length,
      candidates: candidates.length,
      unhealthyListed: unhealthy.length,
      staleExtras: staleExtras.length,
      possibleDuplicates: possibleDuplicates.length,
      declined: declined.length,
    },
    candidates,
    declined,
    unhealthy,
    listedGames,
    staleExtras,
    possibleDuplicates,
  };
}

function categoryLabel(category: GameCategory): string {
  return GAME_CATEGORIES.find((c) => c.key === category)?.label ?? category;
}

/** The report as the markdown the automation pastes into its PR / summary. */
export function renderCatalogAuditMarkdown(report: CatalogAuditReport): string {
  const out: string[] = [];
  out.push(`# Catalog audit — ${report.generatedAt.slice(0, 10)}`);
  out.push("");
  out.push(
    `${report.totals.gamesWithPlayers} games have players · ${report.totals.listed} listed · ` +
      `${report.totals.candidates} candidates · ${report.totals.unhealthyListed} listed games need attention · ` +
      `${report.totals.staleExtras} stale extras · ${report.totals.declined} declined`,
  );
  out.push("");

  out.push("## Candidates (players, not listed)");
  if (report.candidates.length === 0) out.push("_None._");
  else {
    out.push("| Game | URL | Players | Scores (30d) | Parser | Suggested type | Flags |");
    out.push("| --- | --- | ---: | ---: | --- | --- | --- |");
    for (const c of report.candidates) {
      out.push(
        `| ${c.title}${c.suggestedTitle ? ` (→ "${c.suggestedTitle}")` : ""} | ${c.url} | ${c.playerCount} | ${c.scoresInWindow} | ${c.hasParser ? "yes" : "no"} | ${categoryLabel(c.suggestedCategory)} | ${c.flags.join(", ") || "—"} |`,
      );
    }
    out.push("");
    const proposable = proposableCandidates(report);
    out.push(
      "Proposed `OFFICIAL_CATALOG_EXTRAS` entries (review the category). Only candidates with a parser and a formatter and no `objectionable-title` flag are proposed:",
    );
    out.push("");
    if (proposable.length === 0) out.push("_None ready._");
    else {
      out.push("```ts");
      for (const c of proposable) {
        out.push(
          `{ normalizedUrl: ${JSON.stringify(c.normalizedUrl)}, title: ${JSON.stringify(c.suggestedTitle ?? c.title)}, category: ${JSON.stringify(c.suggestedCategory)} },`,
        );
      }
      out.push("```");
    }
    const notReady = report.candidates.filter(
      (c) => !c.flags.includes("objectionable-title") && !isCatalogReady(c),
    );
    if (notReady.length > 0) {
      out.push("");
      out.push(
        `Not ready (needs a parser and a formatter before it can be listed): ${notReady.map((c) => c.title).join(", ")}`,
      );
    }
  }
  out.push("");

  out.push("## Listed games needing attention");
  if (report.unhealthy.length === 0)
    out.push(
      "_All listed games have a parser and a formatter, no open conflicts, and read their recent scores._",
    );
  else {
    for (const h of report.unhealthy) {
      out.push(
        `- **${h.title}** (${h.gameKey ?? "extra"}, ${h.playerCount} players, ${h.scoresInWindow} scores/30d): ${h.issues.join("; ")}`,
      );
    }
  }
  out.push("");

  out.push("## Stale extras (listed, no games row)");
  if (report.staleExtras.length === 0) out.push("_None._");
  else for (const e of report.staleExtras) out.push(`- ${e.title} — \`${e.normalizedUrl}\``);
  out.push("");

  out.push("## Declined (researched, not listed)");
  if (report.declined.length === 0) out.push("_None._");
  else
    for (const d of report.declined) out.push(`- ${d.title} — \`${d.normalizedUrl}\`: ${d.reason}`);
  out.push("");

  out.push("## Possible duplicates (a human decides)");
  if (report.possibleDuplicates.length === 0) out.push("_None._");
  else {
    const label = (g: PlayedGame) => `${g.title} \`${g.normalizedUrl}\` (${g.playerCount} players)`;
    for (const d of report.possibleDuplicates) {
      const [a, b] = d.games;
      out.push(
        d.reason === "alias-not-merged"
          ? `- **Alias not merged:** ${label(a)} → ${label(b)}. Run \`admin:merge-games --from=${a.normalizedUrl} --into=${b.normalizedUrl}\` (dry run first).`
          : `- ${d.reason === "same-site" ? "Same site" : "Same name"}: ${label(a)} and ${label(b)}. Same game → \`GAME_URL_ALIASES\` + \`admin:merge-games\`; its own game → \`REVIEWED_SEPARATE_GAMES\`.`,
      );
    }
  }
  out.push("");

  const registryGap = report.unhealthy.filter((h) => h.gameKey && !gameDefinitionForKey(h.gameKey));
  if (registryGap.length > 0) {
    out.push("## Rows with a game_key the registry no longer knows");
    for (const h of registryGap) out.push(`- ${h.title} (${h.gameKey})`);
    out.push("");
  }
  return out.join("\n");
}
