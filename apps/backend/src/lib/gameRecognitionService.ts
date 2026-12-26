// DB + config wiring around the pure recognizer (lib/gameRecognition.ts):
// who the candidates are for a user, where their examples come from, and the
// shadow-mode log that compares a prediction with the game the user picked.
//
// Everything here runs inside a time budget. The shadow log is awaited inside
// a score post (Lambda freezes un-awaited work), so each step is bounded on
// its own — DB statements by a server-side `statement_timeout`, Jev by the
// time left — and a final cap covers whatever those can't (a stalled socket).

import type { GameRecognizer } from "@workshop/shared/gameRecognition";
import { CATALOG_GAME_DEFINITIONS } from "@workshop/shared/gameRegistry";
import { normalizeGameUrl } from "@workshop/shared/games";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { type DbGame, gameCodeRevisions, gameScores, games, userGames } from "../db/schema.js";
import { getConfig } from "./config.js";
import {
  catalogGameNamedBy,
  compileMatcher,
  type ExampleLoader,
  MAX_EXAMPLES_PER_GAME,
  RECOGNITION_SURFACE_THRESHOLD,
  type RecognitionResult,
  type RecognitionTrace,
  recognizeGame,
  recognizerEvidence,
  selectExamples,
} from "./gameRecognition.js";
import { gameScoreUnit } from "./gameShapes.js";
import { isGamesBetaUser } from "./gamesBeta.js";
import { jevRecognitionJudge } from "./jev.js";
import { logger } from "./logger.js";
import { type DbClient, executeRows } from "./sql.js";
import { teachModeFor } from "./teach/gate.js";

/**
 * The recognition mode in force for one user: `on` for Games beta accounts,
 * otherwise whatever `GAME_RECOGNITION` says. Every gate goes through this,
 * so a user outside the beta gets exactly the global flag's behaviour.
 */
export function recognitionModeFor(userId: string): "off" | "shadow" | "on" {
  return isGamesBetaUser(userId) ? "on" : getConfig().gameRecognition;
}

interface RecognitionCandidateRow {
  game: DbGame;
  inMyGames: boolean;
}

// Stored scores read per game to end up with MAX_EXAMPLES_PER_GAME usable,
// distinct ones (friends post identical texts; some rows are hand-typed junk).
const STORED_SCORES_PER_GAME = MAX_EXAMPLES_PER_GAME * 3;
// Of those, the texts downloaded: enough for MAX_EXAMPLES_PER_GAME after
// `selectExamples` drops a few that name another game.
const DOWNLOADED_PER_GAME = MAX_EXAMPLES_PER_GAME + 5;

/**
 * What the shadow log may add to a score post, in total. Jev answers in
 * ~120ms p50 / ~200ms p95 and is asked on ~0.5% of posts; the DB steps are
 * single-digit ms. 400ms lets ~95% of Jev calls finish and bounds the rest.
 */
export const SHADOW_BUDGET_MS = 400;
/** The paste-sheet endpoint: a person is waiting, but not for long. */
const ENDPOINT_BUDGET_MS = 2500;
/** Server-side ceiling on each recognition DB step (`statement_timeout`). */
const DB_STEP_TIMEOUT_MS = 150;
/** Not worth starting a Jev call with less than this left. */
const MIN_JUDGE_MS = 50;
/** Room for the bounded steps to report their own timeout before the cap does. */
const SHADOW_CAP_SLACK_MS = 50;

const URL_IN_TEXT = /(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s?#]*)?/gi;
const MAX_URL_KEYS = 64;
const MAX_PATH_DEPTH = 6;

/**
 * Every `games.normalized_url` a link in the text could belong to: the host,
 * its parent domains (`www.maptap.gg` → `maptap.gg`), and each of those with
 * each leading run of path segments (`nytimes.com/games`,
 * `nytimes.com/games/wordle`). Exact strings, so the catalog lookup is an
 * equality probe on the `normalized_url` unique index.
 */
export function gameUrlKeysIn(text: string): string[] {
  const keys = new Set<string>();
  for (const link of text.match(URL_IN_TEXT) ?? []) {
    const [rawHost = "", ...segments] = link.split("/");
    const labels = rawHost.toLowerCase().split(".");
    const paths = [""];
    for (const segment of segments.slice(0, MAX_PATH_DEPTH)) {
      // "…/play!" and "…/mini." end a sentence, not a path.
      const clean = segment.replace(/[^A-Za-z0-9_-]+$/, "");
      if (!clean) break;
      const parent = paths[paths.length - 1] as string;
      paths.push(`${parent}/${clean}`);
      if (clean !== segment) break;
    }
    for (let i = 0; i + 2 <= labels.length; i++) {
      const host = labels.slice(i).join(".");
      for (const path of paths) {
        keys.add(host + path);
        // `normalized_url` keeps the path's case; a share may not.
        keys.add(host + path.toLowerCase());
      }
    }
    if (keys.size >= MAX_URL_KEYS) break;
  }
  return [...keys].slice(0, MAX_URL_KEYS);
}

// Registry games as recognition candidates, keyed the way `games` stores them.
const REGISTRY_CANDIDATES = CATALOG_GAME_DEFINITIONS.flatMap((def) => {
  const normalizedUrl = normalizeGameUrl(def.canonicalUrl);
  return normalizedUrl ? [{ id: def.key, title: def.title, normalizedUrl }] : [];
});

/**
 * The games a paste by this user could be for: their My Games, plus catalog
 * games they haven't added that the text itself names (so a share from a game
 * outside their list is still recognized, as the registry regexes do today).
 * See `catalogGameNamedBy` for what "names" means.
 *
 * Two index probes, neither of which grows with the catalog: My Games by
 * `user_games (user_id, …)`, and the catalog by exact `normalized_url` — the
 * URLs the text links, plus those of the registry games it names (decided
 * here from the registry, so the query never has to look at titles).
 */
async function loadRecognitionCandidates(
  userId: string,
  text: string,
  options: { includeGameIds?: string[] },
  db: DbClient,
): Promise<RecognitionCandidateRow[]> {
  const mine = await db
    .select({ game: games })
    .from(userGames)
    .innerJoin(games, eq(games.id, userGames.gameId))
    .where(eq(userGames.userId, userId));
  const candidates = new Map<string, RecognitionCandidateRow>(
    mine.map((row) => [row.game.id, { game: row.game, inMyGames: true }]),
  );

  const urlKeys = new Set(gameUrlKeysIn(text));
  for (const def of REGISTRY_CANDIDATES) {
    if (catalogGameNamedBy(text, def, true)) urlKeys.add(def.normalizedUrl);
  }
  const include = (options.includeGameIds ?? []).filter((id) => !candidates.has(id));
  if (urlKeys.size > 0 || include.length > 0) {
    const named = await db
      .select()
      .from(games)
      .where(
        or(
          urlKeys.size > 0 ? inArray(games.normalizedUrl, [...urlKeys]) : undefined,
          include.length > 0 ? inArray(games.id, include) : undefined,
        ),
      );
    for (const game of named) {
      if (candidates.has(game.id)) continue;
      if (include.includes(game.id) || catalogGameNamedBy(text, game, game.gameKey !== null)) {
        candidates.set(game.id, { game, inMyGames: false });
      }
    }
  }
  return [...candidates.values()];
}

/**
 * Loads each game's most recent stored scores, any player's — every posted
 * score is a labelled example of its game. "Recent" is by puzzle day
 * (`period_key`, an ISO date), which is what the existing
 * `(game_id, period_key)` index is ordered by: each game costs one bounded
 * backward index scan no matter how many scores it has. `exclude` keeps one
 * user's score for one day out, so a prediction about a score that was just
 * saved isn't made by looking at that same score.
 */
function storedScoreLoader(
  db: DbClient,
  exclude?: { userId: string; periodKey: string },
): ExampleLoader {
  return async (gameIds) => {
    const byGame = new Map<string, string[]>();
    if (gameIds.length === 0) return byGame;
    const ids = sql.join(
      gameIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const notExcluded = exclude
      ? sql`and (s.user_id <> ${exclude.userId} or s.period_key <> ${exclude.periodKey})`
      : sql``;
    // Score texts are most of what recognition downloads, so repeats and texts
    // too short to be an example (`isUsableExample`; bytes are never fewer than
    // JS characters) stay in the database, and each game is one row. Grouping
    // by bytes ("C"): a locale's rules took 9 ms a game over emoji grids.
    const rows = await executeRows<{ game_id: string; texts: string[] }>(
      db,
      sql`
        select g.id as game_id, array(
          select recent.score_raw
          from (
            select s.score_raw collate "C" as score_raw, row_number() over (order by s.period_key desc) as nth
            from ${gameScores} as s
            where s.game_id = g.id ${notExcluded}
            order by s.period_key desc
            limit ${STORED_SCORES_PER_GAME}
          ) as recent
          where octet_length(recent.score_raw) >= 12
          group by recent.score_raw
          order by min(recent.nth)
          limit ${DOWNLOADED_PER_GAME}
        ) as texts
        from unnest(array[${ids}]) as g(id)
      `,
    );
    for (const row of rows) byGame.set(row.game_id, row.texts);
    return byGame;
  };
}

/**
 * Run one recognition DB step under a server-side `statement_timeout`, so a
 * slow or stuck query is cancelled by Postgres and its promise settles —
 * rather than being abandoned, still holding this container's only connection.
 */
async function boundedDbStep<T>(
  db: DbClient,
  timeoutMs: number,
  step: (db: DbClient) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const ms = Math.max(1, Math.floor(timeoutMs));
    await tx.execute(sql.raw(`set local statement_timeout = ${ms}`));
    return step(tx);
  });
}

/**
 * Where a game's current code must have come from for a client to be handed
 * it. A phone runs the code in QuickJS like the server does, but in-thread:
 * it has the instruction budget and the heap cap, not the worker kill, so a
 * built-in that never yields (`indexOf` over two long strings) would freeze
 * the app rather than fail at 250 ms. Code a person wrote or reviewed is sent;
 * code the teach flow's model wrote from a pasted text is not — its game is
 * still recognized on the device and read by the server. `admin:game-code
 * --review` re-saves a taught parser as an `operator` revision once someone
 * has read it.
 */
const CLIENT_RUNNABLE_CODE_SOURCES: readonly string[] = ["seed", "spec", "operator"];

/**
 * The recognizers a client keeps so it can name a share's game — and read
 * its score — with no request (`GET /v1/games/recognizers`): one per game in
 * the caller's My Games, each with the fingerprint of its stored scores.
 *
 * My Games only, on purpose: a device holds nothing about a game its player
 * has not added — not the catalog, not what friends play. A share for any
 * other game is one these can't place, the client asks the server, and the
 * server's own lookup (`loadRecognitionCandidates`) covers the catalog.
 *
 * Each carries the game's parse code when a client may run it
 * (`CLIENT_RUNNABLE_CODE_SOURCES`) and the caller's scores are read by stored
 * code at all (teach mode, which implies code parsing): the device's reading
 * must be the one the server would make, never the legacy parser's.
 */
export async function loadGameRecognizers(
  userId: string,
  db: DbClient = getDb(),
): Promise<GameRecognizer[]> {
  // Only the columns a recognizer is built from: what a query reads out of
  // the database is metered. The parse code is one of them here (it is what
  // the client runs); the formatter source is not.
  const myGames = await db
    .select({
      id: games.id,
      title: games.title,
      url: games.url,
      normalizedUrl: games.normalizedUrl,
      gameKey: games.gameKey,
      scoreUnit: games.scoreUnit,
      parseCode: games.parseCode,
      codeVersion: games.codeVersion,
    })
    .from(userGames)
    .innerJoin(games, eq(games.id, userGames.gameId))
    .where(eq(userGames.userId, userId));
  const stored = await storedScoreLoader(db)(myGames.map((game) => game.id));

  // Which games' current code a client may run: one probe on the revision
  // each game is at. Skipped entirely for an account stored code doesn't read.
  const runnable = new Set<string>();
  if (teachModeFor(userId) === "on" && myGames.length > 0) {
    const current = await db
      .select({ gameId: gameCodeRevisions.gameId, source: gameCodeRevisions.source })
      .from(gameCodeRevisions)
      .innerJoin(
        games,
        and(
          eq(games.id, gameCodeRevisions.gameId),
          eq(games.codeVersion, gameCodeRevisions.version),
        ),
      )
      .where(
        inArray(
          gameCodeRevisions.gameId,
          myGames.map((game) => game.id),
        ),
      );
    for (const row of current) {
      if (CLIENT_RUNNABLE_CODE_SOURCES.includes(row.source)) runnable.add(row.gameId);
    }
  }

  // An example that names another of these games was filed under the wrong
  // one; the matcher drops it, as it does when the server recognizes.
  const matcher = compileMatcher(myGames);
  return myGames.map((game) => ({
    id: game.id,
    title: game.title,
    url: game.url,
    normalizedUrl: game.normalizedUrl,
    ...recognizerEvidence(selectExamples(game, stored.get(game.id) ?? [], matcher)),
    parser:
      game.parseCode !== null && runnable.has(game.id)
        ? { code: game.parseCode, version: game.codeVersion }
        : null,
    scoreUnit: gameScoreUnit(game),
  }));
}

interface UserRecognition {
  result: RecognitionResult | null;
  match: RecognitionCandidateRow | null;
  candidates: RecognitionCandidateRow[];
  trace: RecognitionTrace;
}

/**
 * Run the whole pipeline for one user's paste within `budgetMs`. Never
 * throws: anything that fails or runs out of time is "no detection".
 */
export async function recognizeGameForUser(
  userId: string,
  text: string,
  options: {
    budgetMs?: number;
    includeGameIds?: string[];
    excludeScore?: { userId: string; periodKey: string };
  } = {},
  db: DbClient = getDb(),
): Promise<UserRecognition> {
  const trace: RecognitionTrace = {};
  const deadline = Date.now() + (options.budgetMs ?? ENDPOINT_BUDGET_MS);
  const remaining = () => deadline - Date.now();
  const dbStepMs = () => Math.min(DB_STEP_TIMEOUT_MS, remaining());
  try {
    const candidates = await boundedDbStep(db, dbStepMs(), (tx) =>
      loadRecognitionCandidates(userId, text, options, tx),
    );
    const result = await recognizeGame(
      text,
      candidates.map((c) => ({
        id: c.game.id,
        title: c.game.title,
        normalizedUrl: c.game.normalizedUrl,
      })),
      {
        trace,
        loadExamples: (gameIds) =>
          boundedDbStep(db, dbStepMs(), (tx) =>
            storedScoreLoader(tx, options.excludeScore)(gameIds),
          ),
        judge: getConfig().typesafeApiKey
          ? async (request) => {
              const timeoutMs = remaining();
              if (timeoutMs < MIN_JUDGE_MS) return null;
              return jevRecognitionJudge(request, { timeoutMs });
            }
          : undefined,
      },
    );
    const match = result ? (candidates.find((c) => c.game.id === result.gameId) ?? null) : null;
    return { result, match, candidates, trace };
  } catch (error) {
    logger.warn("game recognition failed", { error });
    return { result: null, match: null, candidates: [], trace };
  }
}

/**
 * Shadow mode: recognize a score that was just posted and log the prediction
 * next to the game the user actually chose. Observes only — the post has
 * already committed, and nothing here can change or fail it, or hold its
 * response for more than `SHADOW_BUDGET_MS` (plus a few ms of slack). One
 * `kind: "game_recognition_shadow"` line per post; the raw text stays in
 * `game_scores` (join on user_id + game_id + period_key), not in the logs.
 *
 * Runs only while the mode in force is `shadow`. With recognition `on` the
 * decision is already made — and logged as `game_recognition` — by the
 * preview the client showed, or by the post itself when no preview was seen
 * (`handleScoreUpsertV2`); running it again here would only hold the post's
 * response for up to the budget to log the same answer twice.
 */
export async function shadowRecognizePostedScore(input: {
  userId: string;
  gameId: string;
  periodKey: string;
  scoreRaw: string;
}): Promise<void> {
  if (recognitionModeFor(input.userId) !== "shadow") return;
  const startedAt = Date.now();
  const base = {
    kind: "game_recognition_shadow",
    user_id: input.userId,
    period_key: input.periodKey,
    actual_game_id: input.gameId,
    raw_length: input.scoreRaw.length,
  };

  // Every step above is bounded on its own, so this cap should never be what
  // ends the wait. It is here for what a statement timeout can't reach — a
  // connection that has stopped answering.
  let capTimer: ReturnType<typeof setTimeout> | undefined;
  const capped = new Promise<null>((resolve) => {
    capTimer = setTimeout(() => resolve(null), SHADOW_BUDGET_MS + SHADOW_CAP_SLACK_MS);
  });
  const recognition = await Promise.race([
    recognizeGameForUser(input.userId, input.scoreRaw, {
      budgetMs: SHADOW_BUDGET_MS,
      includeGameIds: [input.gameId],
      excludeScore: { userId: input.userId, periodKey: input.periodKey },
    }),
    capped,
  ]);
  clearTimeout(capTimer);
  if (!recognition) {
    logger.warn("game recognition shadow", {
      ...base,
      outcome: "capped",
      duration_ms: Date.now() - startedAt,
    });
    return;
  }

  const { result, candidates, trace } = recognition;
  const surfaced = result !== null && result.confidence >= RECOGNITION_SURFACE_THRESHOLD;
  logger.info("game recognition shadow", {
    ...base,
    predicted_game_id: result?.gameId ?? null,
    method: result?.method ?? null,
    confidence: result?.confidence ?? null,
    // What the user would have seen: a prompt for the right game, a prompt
    // for the wrong one, or nothing.
    outcome: !surfaced ? "none" : result.gameId === input.gameId ? "agree" : "disagree",
    best_guess: trace.bestGuess ?? null,
    candidates: candidates.length,
    cheap_hits: trace.cheapHits?.length ?? 0,
    judge_called: trace.judgeCalled ?? false,
    judge_failed: trace.judgeFailed ?? false,
    duration_ms: Date.now() - startedAt,
  });
}
