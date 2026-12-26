// What the daily catalog audit task needs to know about a game before it
// writes the game's parser and formatter: the stored code, how its scores have
// been read, and the distinct share texts players actually posted
// (docs/catalog-ops-runbook.md → "Research a game"). Read-only; the script
// wrapper (scripts/catalog-research.ts) uses a read-only transaction.
//
// The output carries real players' share text but never a user id, a name the
// app stores, or an email. Share text can still quote a name or a personal
// link, so `publicText` is the version that may go into the public repo (as a
// parser or formatter example) or a PR: links have their tokens replaced and
// @handles are dropped. A person still reads it before it is committed.

import { and, desc, eq, gte, or, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { type DbGame, gameScores, games, userGames } from "../db/schema.js";
import { toIsoString } from "./dates.js";
import type { DbClient } from "./sql.js";

const WINDOW_DAYS = 30;
/** Rows read to find distinct texts: the newest N, so a game with years of history stays cheap. */
const SAMPLE_SCAN_ROWS = 600;

interface ResearchSample {
  /** The share as posted (private: keep it in the task transcript). */
  text: string;
  /** Present when it differs from `text`: the version that may be committed or quoted in a PR. */
  publicText?: string;
  /** How many of the scanned rows carry exactly this text. */
  rows: number;
  /** The newest day it was posted for. */
  lastDay: string;
  /** How the newest such row was read: `score` | `no_result` | `failed` | null (legacy). */
  status: string | null;
  value: number | null;
  /** `parsed` | `picked` (a player chose the number) | null. */
  source: string | null;
  summary: string | null;
}

export interface GameResearch {
  gameId: string;
  title: string;
  url: string;
  normalizedUrl: string;
  gameKey: string | null;
  scoreDirection: string;
  scoreUnit: string | null;
  codeVersion: number;
  parseConflictAt: string | null;
  parseCode: string | null;
  formatCode: string | null;
  players: number;
  scores: {
    total: number;
    inWindow: number;
    /** Rows in the window by `parse_status` (`legacy` = NULL). */
    byStatus: Record<string, number>;
    /** Rows in the window whose value a player picked. */
    picked: number;
  };
  samples: ResearchSample[];
}

/** Find games by uuid, registry key or normalized URL. Unknown refs are returned in `missing`. */
export async function findResearchGames(
  refs: readonly string[],
  db: DbClient = getDb(),
): Promise<{ found: DbGame[]; missing: string[] }> {
  const found: DbGame[] = [];
  const missing: string[] = [];
  for (const ref of refs) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(ref);
    const rows = await db
      .select()
      .from(games)
      .where(isUuid ? eq(games.id, ref) : or(eq(games.gameKey, ref), eq(games.normalizedUrl, ref)));
    if (rows[0]) found.push(rows[0]);
    else missing.push(ref);
  }
  return { found, missing };
}

export async function researchGame(
  game: DbGame,
  opts: { samples?: number; now?: Date } = {},
  db: DbClient = getDb(),
): Promise<GameResearch> {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const maxSamples = opts.samples ?? 15;

  const [players] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(userGames)
    .where(eq(userGames.gameId, game.id));
  const [totals] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(gameScores)
    .where(eq(gameScores.gameId, game.id));
  const statusRows = await db
    .select({
      status: gameScores.parseStatus,
      n: sql<number>`count(*)::int`,
      picked: sql<number>`count(*) filter (where ${gameScores.scoreSource} = 'picked')::int`,
    })
    .from(gameScores)
    .where(and(eq(gameScores.gameId, game.id), gte(gameScores.updatedAt, since)))
    .groupBy(gameScores.parseStatus);
  const byStatus: Record<string, number> = {};
  let inWindow = 0;
  let picked = 0;
  for (const r of statusRows) {
    byStatus[r.status ?? "legacy"] = r.n;
    inWindow += r.n;
    picked += r.picked;
  }

  const recent = await db
    .select({
      raw: gameScores.scoreRaw,
      periodKey: gameScores.periodKey,
      status: gameScores.parseStatus,
      value: gameScores.scoreValue,
      source: gameScores.scoreSource,
      summary: gameScores.scoreSummary,
    })
    .from(gameScores)
    .where(eq(gameScores.gameId, game.id))
    .orderBy(desc(gameScores.updatedAt))
    .limit(SAMPLE_SCAN_ROWS);

  return {
    gameId: game.id,
    title: game.title,
    url: game.url,
    normalizedUrl: game.normalizedUrl,
    gameKey: game.gameKey,
    scoreDirection: game.scoreDirection,
    scoreUnit: game.scoreUnit,
    codeVersion: game.codeVersion,
    parseConflictAt: game.parseConflictAt ? toIsoString(game.parseConflictAt) : null,
    parseCode: game.parseCode,
    formatCode: game.formatCode,
    players: players?.n ?? 0,
    scores: { total: totals?.n ?? 0, inWindow, byStatus, picked },
    samples: distinctSamples(recent, maxSamples),
  };
}

interface ScannedRow {
  raw: string | null;
  periodKey: string;
  status: string | null;
  /** `numeric` comes back from Postgres as a string. */
  value: string | number | null;
  source: string | null;
  summary: string | null;
}

/**
 * One sample per distinct text, newest first, keeping the first (newest) row's
 * reading. Unread and picked texts come first: they are what a new parser has
 * to get right, and a game with 500 identical good reads needs no more of them.
 */
function distinctSamples(rows: readonly ScannedRow[], max: number): ResearchSample[] {
  const byText = new Map<string, ResearchSample>();
  for (const r of rows) {
    const text = r.raw ?? "";
    if (!text.trim()) continue;
    const seen = byText.get(text);
    if (seen) {
      seen.rows += 1;
      continue;
    }
    const publicText = anonymizeShareText(text);
    byText.set(text, {
      text,
      ...(publicText === text ? {} : { publicText }),
      rows: 1,
      lastDay: r.periodKey,
      status: r.status,
      value: r.value === null ? null : Number(r.value),
      source: r.source,
      summary: r.summary,
    });
  }
  const needsAttention = (s: ResearchSample) =>
    s.status === "failed" || s.status === null || s.source === "picked";
  const all = [...byText.values()];
  return [...all.filter(needsAttention), ...all.filter((s) => !needsAttention(s))].slice(0, max);
}

/** A path segment that is a plain word (`c`, `play`, `games`, `index.html`) and identifies no one. */
const PLAIN_SEGMENT = /^(?:[a-z]+(?:-[a-z]+)*|[a-z0-9-]+\.html?)$/;

/**
 * A share as it may appear in the public repo or a PR: every link keeps its
 * host and its plain-word path segments, other segments (challenge tokens,
 * user ids, dates) become `ABC123`, and the query and fragment go; an
 * @handle becomes `@player`. Names written into a share as plain text are
 * not detectable here: a person reads the text before it is committed.
 */
export function anonymizeShareText(raw: string): string {
  return raw
    .replace(/\bhttps?:\/\/[^\s<>]+/gi, (url) => {
      const m = url.match(/^(https?:\/\/[^/?#]+)([^?#]*)/i);
      if (!m) return url;
      const [, origin, path = ""] = m;
      const segments = path
        .split("/")
        .map((seg) => (seg === "" || PLAIN_SEGMENT.test(seg) ? seg : "ABC123"));
      return `${origin}${segments.join("/")}`;
    })
    .replace(/(^|[\s(])@[A-Za-z0-9_.]{2,}/g, "$1@player");
}
