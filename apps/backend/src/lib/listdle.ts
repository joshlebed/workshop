// Listdle comparison for the daily catalog audit (docs/catalog-ops-runbook.md →
// "Listdle"). Listdle (listdle.com) is a hand-curated directory of daily games.
// We compare what both catalogs know about a listed game: its name, its type
// and its address. A difference is a lead to check on the game's own site,
// never proof that we are wrong, and nothing here changes the catalog.
//
// Cost is fixed however large either catalog grows: three requests, no page per
// game. `/robots.txt` says whether we may read, `/map/` carries every game with
// its play link, and `/sitemap.xml` says how many games there should be, so a
// short read shows up as partial coverage. No retries.
//
// Everything read from the site is untrusted data: it is parsed as data (never
// evaluated), checked field by field, clipped, and escaped in the report. A
// failure becomes a line in the report; it never fails the audit.

import { type GameCategory, identifyGameByUrl } from "@workshop/shared/gameRegistry";
import { normalizeGameUrl } from "@workshop/shared/games";
import { z } from "zod";

const ORIGIN = "https://listdle.com";
const CATALOG_PATH = "/map/";
const SITEMAP_PATH = "/sitemap.xml";
const USER_AGENT_TOKEN = "catalog-metadata-check";
const FETCH_TIMEOUT_MS = 20_000;
/** The catalog page was 0.4 MB for 1,102 games in Dec 2026. Past the cap we stop and say so. */
const MAX_BYTES = 16 * 1024 * 1024;
/** Rows per table in the markdown. The JSON report always has every row. */
const MAX_ROWS = 15;

type DifferenceField = "title" | "type" | "address" | "same-name";

interface ReviewedDifference {
  /** Our `games.normalized_url`. */
  normalizedUrl: string;
  field: DifferenceField;
  /** Listdle's value when it was reviewed, exactly as the JSON report has it. A new value is reported again. */
  theirs: string;
  reason: string;
}

/**
 * Differences a past audit checked and settled in our favor. The report counts
 * them and stops listing them. See the runbook before adding one.
 */
const REVIEWED_LISTDLE_DIFFERENCES: ReadonlyArray<ReviewedDifference> = [
  {
    normalizedUrl: "flagle.io",
    field: "same-name",
    theirs: "flagle-game.com/daily",
    reason: "another site's flag game; flagle.io is a separate site with its own daily",
  },
  {
    normalizedUrl: "geogridgame.com",
    field: "same-name",
    theirs: "geographygrid.com",
    reason: "another site's country grid with its own puzzle numbers",
  },
  {
    normalizedUrl: "lnkd.in/tango",
    field: "same-name",
    theirs: "puzzletheory.fun/games/tango",
    reason: "another site's free alternative to LinkedIn's Tango, with its own daily board",
  },
  {
    normalizedUrl: "playplain.app",
    field: "title",
    theirs: "Jetish",
    reason: 'Jetish is the site; the game is still Plain ("play Plain on Jetish", "PLAIN #69")',
  },
  {
    normalizedUrl: "spotle.movie",
    field: "title",
    theirs: "Spotle Movie",
    reason: 'the site calls itself "Spotle Movies"',
  },
  {
    normalizedUrl: "travle.earth",
    field: "title",
    theirs: "Travle Earth",
    reason: 'the site calls itself "Travle"; "earth" is only its domain',
  },
];

/**
 * Listdle's categories that mean the same as one of ours. The rest (history,
 * estimation, price, spatial, skill, memory, color, …) cut across our types, so
 * a game in one of them has no type to compare.
 */
const COMPARABLE_CATEGORIES: ReadonlyMap<string, GameCategory> = new Map([
  ["word", "words"],
  ["geography", "geography"],
  ["trivia", "trivia"],
  ["logic", "puzzles"],
  ["math", "puzzles"],
  ["music", "music-movies"],
  ["movies", "music-movies"],
  ["sports", "sports"],
]);

export interface ListedGame {
  title: string;
  normalizedUrl: string;
  gameKey: string | null;
  category: GameCategory;
}

interface ListdleGame {
  slug: string;
  title: string;
  category: string;
  url: string;
  /** `url` as we would store it. */
  address: string;
}

export interface ListdleCatalog {
  games: ListdleGame[];
  /** Entries on the page we could not read. */
  unreadable: number;
  /** Games in the sitemap that the page did not give us; null when the sitemap could not be read. */
  missing: string[] | null;
}

interface ListdleDifference {
  normalizedUrl: string;
  title: string;
  field: DifferenceField;
  ours: string;
  theirs: string;
  /** Listdle's page for the game. */
  source: string;
}

export type ListdleReport =
  | { status: "unavailable"; reason: string }
  | {
      status: "complete" | "partial";
      /** Why coverage is partial. Empty when complete. */
      coverageNotes: string[];
      listdleGames: number;
      listed: number;
      matched: number;
      /** Listed games Listdle does not have. Normal: it is one curated list. */
      unmatched: string[];
      /** The same game in both catalogs, described differently. */
      differences: ListdleDifference[];
      /** Same name, another site: the same game moved, or a different game. */
      uncertain: ListdleDifference[];
      /** Differences left out because `REVIEWED_LISTDLE_DIFFERENCES` settles them. */
      reviewed: number;
    };

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

class ListdleError extends Error {}

/** GETs one page of the site. Refuses redirects, so we only ever read listdle.com. */
async function getText(fetchPage: Fetch, path: string): Promise<{ status: number; body: string }> {
  try {
    const res = await fetchPage(`${ORIGIN}${path}`, {
      redirect: "error",
      headers: { "User-Agent": `${USER_AGENT_TOKEN}/1.0` },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      return { status: res.status, body: "" };
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of res.body) {
      total += chunk.byteLength;
      if (total > MAX_BYTES) throw new ListdleError(`${path} is over ${MAX_BYTES} bytes`);
      chunks.push(chunk);
    }
    return { status: res.status, body: Buffer.concat(chunks).toString("utf8") };
  } catch (error) {
    if (error instanceof ListdleError) throw error;
    const name = error instanceof Error ? error.name : "unknown error";
    throw new ListdleError(
      name === "TimeoutError"
        ? `${path} timed out after ${FETCH_TIMEOUT_MS / 1000}s`
        : `${path} could not be fetched (${name})`,
    );
  }
}

/** Whether robots.txt lets us read `path`: our own group if there is one, else `*`; longest rule wins. */
export function robotsAllows(robots: string, path: string): boolean {
  const groups = new Map<string, { allow: boolean; rule: string }[]>();
  let agents: string[] = [];
  let inRules = false;
  for (const line of robots.split(/\r?\n/)) {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*([^#\s]*)/i.exec(line);
    if (!m) continue;
    const field = m[1]?.toLowerCase();
    const value = m[2] ?? "";
    if (field === "user-agent") {
      if (inRules) agents = [];
      inRules = false;
      agents.push(value.toLowerCase());
      if (!groups.has(value.toLowerCase())) groups.set(value.toLowerCase(), []);
      continue;
    }
    inRules = true;
    if (value === "") continue; // "Disallow:" allows everything
    for (const agent of agents) groups.get(agent)?.push({ allow: field === "allow", rule: value });
  }
  const rules = groups.get(USER_AGENT_TOKEN) ?? groups.get("*") ?? [];
  const matching = rules
    .filter(({ rule }) => {
      const pattern = rule.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*");
      return new RegExp(`^${pattern}`).test(path);
    })
    .sort((a, b) => b.rule.length - a.rule.length || Number(b.allow) - Number(a.allow));
  return matching[0]?.allow ?? true;
}

const listdleEntry = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,119}$/i),
  title: z.string(),
  category: z.string(),
  url: z.url({ protocol: /^https?$/ }),
});

const STRING = String.raw`"[^"\\]*(?:\\.[^"\\]*)*"`;

/** Site text as one short plain line: no control or invisible characters. */
const plain = (text: string) =>
  text
    .replace(/[\p{C}\s]+/gu, " ")
    .trim()
    .slice(0, 120);

/**
 * The games in the page's data block, `games:[{id:1,slug:"wordle",…}]`: a
 * JavaScript literal with bare keys. We cut out the array and rewrite it as
 * JSON, so nothing from the site runs. Throws when the block is missing or cut
 * short.
 */
export function parseListdlePage(html: string): Pick<ListdleCatalog, "games" | "unreadable"> {
  const start = /\bgames:(?=\[\{)/.exec(html);
  if (!start) throw new ListdleError(`${CATALOG_PATH} has no game list (the page changed)`);
  const from = start.index + start[0].length;
  const tokens = new RegExp(`${STRING}|[[\\]{}]`, "g");
  tokens.lastIndex = from;
  let depth = 0;
  let end = -1;
  for (let m = tokens.exec(html); m; m = tokens.exec(html)) {
    if (m[0] === "[" || m[0] === "{") depth += 1;
    else if (m[0] === "]" || m[0] === "}") depth -= 1;
    if (depth === 0) {
      end = tokens.lastIndex;
      break;
    }
  }
  if (end < 0) throw new ListdleError(`${CATALOG_PATH} ends in the middle of the game list`);

  const json = html
    .slice(from, end)
    .replace(
      new RegExp(`${STRING}|[A-Za-z_$][\\w$]*(?=:)|!0|!1|void 0|(?<!\\d)\\.(?=\\d)`, "g"),
      (token) => {
        if (token.startsWith('"')) return token;
        if (token === "!0") return "true";
        if (token === "!1") return "false";
        if (token === "void 0") return "null";
        return token === "." ? "0." : `"${token}"`;
      },
    );
  let entries: unknown;
  try {
    entries = JSON.parse(json);
  } catch {
    throw new ListdleError(`${CATALOG_PATH} has a game list we cannot read (the format changed)`);
  }
  const games: ListdleGame[] = [];
  let unreadable = 0;
  for (const entry of z.array(z.unknown()).parse(entries)) {
    const parsed = listdleEntry.safeParse(entry);
    const address = parsed.success ? addressKey(parsed.data.url) : null;
    const title = parsed.success ? plain(parsed.data.title) : "";
    if (!parsed.success || !address || !title) {
      unreadable += 1;
      continue;
    }
    const { slug, category, url } = parsed.data;
    games.push({ slug, title, category: plain(category).toLowerCase(), url, address });
  }
  if (games.length === 0) throw new ListdleError(`${CATALOG_PATH} has no game we can read`);
  return { games, unreadable };
}

/** Reads Listdle's catalog in three requests. Throws `ListdleError` when there is nothing to compare. */
export async function fetchListdleCatalog(fetchPage: Fetch = fetch): Promise<ListdleCatalog> {
  const robots = await getText(fetchPage, "/robots.txt");
  // No robots.txt (4xx) means no rules. A server error means we don't know, so we don't read.
  if (robots.status >= 500 || robots.status === 429) {
    throw new ListdleError(`/robots.txt answered ${robots.status}`);
  }
  if (!robotsAllows(robots.body, CATALOG_PATH)) {
    throw new ListdleError(`robots.txt does not allow ${CATALOG_PATH}`);
  }
  const page = await getText(fetchPage, CATALOG_PATH);
  if (page.body === "") throw new ListdleError(`${CATALOG_PATH} answered ${page.status}`);
  const { games, unreadable } = parseListdlePage(page.body);

  let missing: string[] | null = null;
  if (robotsAllows(robots.body, SITEMAP_PATH)) {
    const sitemap = await getText(fetchPage, SITEMAP_PATH).catch(() => null);
    const slugs = [...(sitemap?.body ?? "").matchAll(/\/games\/([a-z0-9_-]{1,120})\/?<\/loc>/gi)];
    if (slugs.length > 0) {
      const read = new Set(games.map((g) => g.slug));
      missing = slugs.map((m) => m[1] ?? "").filter((slug) => !read.has(slug));
    }
  }
  return { games, unreadable, missing };
}

/** A game's address for comparison: our dedup key (aliases applied), case and index page ignored. */
function addressKey(url: string): string | null {
  const key = normalizeGameUrl(url)
    ?.toLowerCase()
    .replace(/\/index\.(?:html?|php)$/, "");
  return key ? normalizeGameUrl(key) : null;
}

const hostOf = (address: string) => address.split("/")[0] ?? address;

/** A name without case, accents, spaces and punctuation. */
function nameKey(title: string): string {
  const folded = title.normalize("NFKD").toLowerCase();
  return folded.replace(/[^\p{L}\p{N}]/gu, "") || folded.trim();
}

/** Names that differ only in "The", "Daily" or "Game" name the same thing. */
const looseNameKey = (title: string) =>
  nameKey(title.replace(/\b(?:the|daily|game)\b/gi, " ")) || nameKey(title);

function groupBy<T>(items: ReadonlyArray<T>, key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const group = out.get(key(item));
    if (group) group.push(item);
    else out.set(key(item), [item]);
  }
  return out;
}

/**
 * Pairs each listed game with Listdle's entry for it and compares them.
 *
 * A pair is sure when both have one address, or one name on one site, or one
 * name at an address our registry knows for that game. A shared name alone is
 * uncertain. A shared site alone is nothing: one site hosts many games.
 */
export function compareWithListdle(
  listed: ReadonlyArray<ListedGame>,
  catalog: ListdleCatalog,
  reviewedDifferences: ReadonlyArray<ReviewedDifference> = REVIEWED_LISTDLE_DIFFERENCES,
): Exclude<ListdleReport, { status: "unavailable" }> {
  const byAddress = groupBy(catalog.games, (g) => g.address);
  const byName = groupBy(catalog.games, (g) => nameKey(g.title));
  const settled = new Set(
    reviewedDifferences.map((r) => JSON.stringify([r.normalizedUrl, r.field, r.theirs])),
  );
  const differences: ListdleDifference[] = [];
  const uncertain: ListdleDifference[] = [];
  const unmatched: string[] = [];
  let matched = 0;
  let reviewed = 0;

  for (const game of listed) {
    const add = (field: DifferenceField, ours: string, theirs: string, entry: ListdleGame) => {
      if (settled.has(JSON.stringify([game.normalizedUrl, field, theirs]))) {
        reviewed += 1;
        return;
      }
      (field === "same-name" ? uncertain : differences).push({
        normalizedUrl: game.normalizedUrl,
        title: game.title,
        field,
        ours,
        theirs,
        source: `${ORIGIN}/games/${entry.slug}/`,
      });
    };
    const address = addressKey(game.normalizedUrl) ?? game.normalizedUrl;
    const sameAddress = byAddress.get(address) ?? [];
    const sameName = byName.get(nameKey(game.title)) ?? [];
    const sameSite = sameName.find((e) => hostOf(e.address) === hostOf(address));
    const entry =
      sameAddress.find((e) => sameName.includes(e)) ??
      sameAddress[0] ??
      sameName.find((e) => game.gameKey && identifyGameByUrl(e.url)?.key === game.gameKey) ??
      sameSite;
    if (!entry) {
      if (sameName.length === 0) unmatched.push(game.normalizedUrl);
      for (const e of sameName) add("same-name", address, e.address, e);
      continue;
    }
    matched += 1;
    if (sameAddress.length === 0 && entry === sameSite) {
      add("address", address, entry.address, entry);
    }
    if (looseNameKey(entry.title) !== looseNameKey(game.title)) {
      add("title", game.title, entry.title, entry);
    }
    const type = COMPARABLE_CATEGORIES.get(entry.category);
    if (type && type !== game.category) add("type", game.category, entry.category, entry);
  }

  const coverageNotes: string[] = [];
  if (catalog.unreadable > 0) {
    coverageNotes.push(`${catalog.unreadable} entries on the page could not be read`);
  }
  if (catalog.missing === null) {
    coverageNotes.push("the sitemap could not be read, so the total is unchecked");
  } else if (catalog.missing.length > 0) {
    coverageNotes.push(`${catalog.missing.length} games in the sitemap were not read`);
  }
  return {
    status: coverageNotes.length > 0 ? "partial" : "complete",
    coverageNotes,
    listdleGames: catalog.games.length,
    listed: listed.length,
    matched,
    unmatched,
    differences,
    uncertain,
    reviewed,
  };
}

/** Fetch and compare. Never throws: whatever goes wrong is the report's reason. */
export async function runListdleComparison(
  listed: ReadonlyArray<ListedGame>,
  fetchPage: Fetch = fetch,
): Promise<ListdleReport> {
  try {
    return compareWithListdle(listed, await fetchListdleCatalog(fetchPage));
  } catch (error) {
    const reason = error instanceof ListdleError ? error.message : `unexpected error (${error})`;
    return { status: "unavailable", reason: plain(reason) };
  }
}

/** Untrusted text inside a markdown table cell: no markup, links or mentions. */
const cell = (text: string) =>
  plain(text)
    .replace(/[\\`*_[\]<>|]/g, "\\$&")
    .replace(/@/g, "@\u200b")
    .replace(/:\/\//g, ":\u200b//");

function table(rows: ReadonlyArray<ListdleDifference>): string[] {
  const out = ["| Game | Differs in | Ours | Listdle |", "| --- | --- | --- | --- |"];
  for (const r of rows.slice(0, MAX_ROWS)) {
    out.push(
      `| ${cell(r.title)} (${cell(r.normalizedUrl)}) | ${r.field} | ${cell(r.ours)} | ${cell(r.theirs)} ([source](${r.source})) |`,
    );
  }
  if (rows.length > MAX_ROWS) {
    out.push(
      "",
      `Showing ${MAX_ROWS} of ${rows.length}, most players first. The JSON report has all of them.`,
    );
  }
  return out;
}

/** The report's Listdle section. Its length is bounded whatever the catalogs' sizes. */
export function renderListdleMarkdown(report: ListdleReport): string {
  const out = ["## Listdle comparison (leads to check, not corrections)"];
  if (report.status === "unavailable") {
    out.push(
      `**Unavailable: ${cell(report.reason)}.** Nothing was compared. The rest of the audit is unaffected.`,
    );
    return `${out.join("\n")}\n`;
  }
  if (report.status === "partial") {
    out.push(`**Partial coverage: ${report.coverageNotes.join("; ")}.**`, "");
  }
  out.push(
    `Read ${report.listdleGames} Listdle games. Of our ${report.listed} listed games, ${report.matched} matched, ` +
      `${report.listed - report.matched - report.unmatched.length} share only a name, ${report.unmatched.length} not found (normal). ` +
      `${report.reviewed} settled differences hidden.`,
    "",
    `### Same game, different details (${report.differences.length})`,
    ...(report.differences.length > 0 ? table(report.differences) : ["_None._"]),
    "",
    `### Same name, another site (${report.uncertain.length}): one game or two?`,
    ...(report.uncertain.length > 0 ? table(report.uncertain) : ["_None._"]),
  );
  return `${out.join("\n")}\n`;
}
