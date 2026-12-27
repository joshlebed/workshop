// Like pending nudges, pending scores are a projection over server data.
// A poll can change a friend's row mid-post. Settling drops only this write.
import type { QueryClient } from "@tanstack/react-query";
import { identifyGameByUrl } from "@workshop/shared/gameRegistry";
import type {
  Game,
  GameLeaderboardResponse,
  GameScore,
  GameStandingsEntry,
  GamesResponse,
  MyGame,
  UpsertGameScoreRequest,
} from "@workshop/shared/games";
import { hasScoreCredit, normalizeGameUrl } from "@workshop/shared/games";
import { rankEntries } from "@workshop/shared/ranking";
import { type PostedScoreViewer, replaceScore } from "./postedScore";
import type { ScorePostExtras } from "./scorePicker";
import { previewScore, specForGame, type TaughtScoreSpec } from "./scoreSpecs";
import { summarizeGameScoreBody } from "./scoresSummary";

type Target = { gameId: string; url?: string } | { gameId: null; url: string };
type Post = Target & {
  kind: "post" | "fix";
  scoreRaw: string;
  inviteeIds?: string[];
  entrySource?: UpsertGameScoreRequest["entrySource"];
  extras?: ScorePostExtras;
  taught?: TaughtScoreSpec;
  note?: string | null;
  noteSpoiler?: boolean;
  /** Move is a post followed by a clear, in that order. */
  moveFrom?: string;
  /** Pin the revision at tap time. A queued post may inherit its predecessor's confirmed revision. */
  basis?: ScoreBasis;
};
export type ScoreBasis = { updatedAt: string | null; predecessorId?: number };
export type ScoreWrite = { title: string; periodKey: string } & (
  | Post
  | { kind: "clear"; gameId: string }
  | { kind: "note"; gameId: string; note: string | null; noteSpoiler?: boolean }
);
export type PendingScore = ScoreWrite & {
  viewer: PostedScoreViewer;
  timestamp: string;
  scope?: string;
};

export const SCORE_WRITES = ["games", "score-write"] as const;
export const PENDING_SCORES = { mutationKey: SCORE_WRITES, status: "pending" } as const;

export function targets(write: ScoreWrite, gameId: string, url?: string) {
  return (
    write.gameId === gameId ||
    (write.gameId === null && !!url && normalizeGameUrl(write.url) === normalizeGameUrl(url))
  );
}

export function affects(write: ScoreWrite, gameId: string, url?: string) {
  return targets(write, gameId, url) || (write.kind === "post" && write.moveFrom === gameId);
}

export function scoreScope(write: PendingScore) {
  if (write.scope) return write.scope;
  return `score:${write.periodKey}:${write.gameId ?? normalizeGameUrl(write.url)}`;
}

// Mutation order, not wall-clock time (two taps can share a millisecond).
// Clearing the cache on sign-out also retires every callback and retry.
export function currentWrite(client: QueryClient, write: PendingScore): boolean {
  const rows = client.getMutationCache().findAll({ mutationKey: SCORE_WRITES });
  const index = rows.findIndex((m) => m.state.variables === write);
  return (
    index >= 0 &&
    !rows.slice(index + 1).some((m) => {
      const later = m.state.variables as PendingScore;
      // A note cannot resolve an earlier failed correction (or vice versa).
      if (
        (write.kind === "fix" && later.kind === "note") ||
        (write.kind === "note" && later.kind === "fix")
      )
        return false;
      return (
        later.periodKey === write.periodKey &&
        (scoreScope(later) === scoreScope(write) ||
          (write.gameId && affects(later, write.gameId)) ||
          (write.kind === "post" && write.moveFrom && affects(later, write.moveFrom)))
      );
    })
  );
}

function project(
  entries: GameStandingsEntry[],
  write: PendingScore,
  game?: Game,
  gameId = game?.id,
  avatar?: GameStandingsEntry,
) {
  const { viewer, timestamp } = write;
  if (write.kind === "note")
    return entries.map((e) =>
      e.userId === viewer.id ? { ...e, note: write.note, noteSpoiler: write.noteSpoiler } : e,
    );
  const direction = game?.scoreDirection ?? "desc";
  if (
    write.kind === "clear" ||
    (write.kind === "post" && write.moveFrom && write.moveFrom === gameId)
  ) {
    return rankEntries(
      entries.filter((e) => e.userId !== viewer.id),
      direction,
    );
  }
  const { scoreRaw, extras, taught } = write;
  const reading = extras?.reading;
  const picked = extras?.body.pick;
  const spec = game ? specForGame(game) : identifyGameByUrl(write.url)?.spec;
  // Never treat the puzzle number as a score while waiting for a parser.
  const scoreValue =
    taught?.expectedValue ??
    (reading && (reading.loss || picked || reading.summary !== undefined || reading.value !== null)
      ? reading.value
      : spec
        ? previewScore(scoreRaw, spec).value
        : null);
  const score: GameScore = {
    userId: viewer.id,
    gameId: gameId ?? write.gameId ?? "",
    periodKey: write.periodKey,
    scoreRaw,
    scoreValue,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...(write.note !== undefined ? { note: write.note, noteSpoiler: write.noteSpoiler } : {}),
    ...(picked ? { scoreSource: "picked" } : {}),
    ...(reading?.loss || scoreValue !== null
      ? {
          parseStatus: reading?.loss ? "no_result" : "score",
          scoreSummary:
            reading?.summary ??
            summarizeGameScoreBody(game ?? { title: write.title, url: null }, {
              scoreRaw,
              scoreValue,
            }),
        }
      : {}),
  };
  return rankEntries(
    replaceScore(entries, score, viewer, avatar),
    extras?.scoreDirection ?? taught?.scoreDirection ?? direction,
  );
}

export function withPendingScoresOnGames(
  list: GamesResponse,
  pending: readonly PendingScore[],
): GamesResponse {
  if (!pending.length) return list;
  const avatar = list.games
    .flatMap((g) => g.standings.entries)
    .find((e) => e.userId === pending[0]?.viewer.id);
  const games = list.games.map((mg) => {
    let standings = mg.standings;
    for (const write of pending) {
      if (write.periodKey !== standings.periodKey || !affects(write, mg.gameId, mg.game.url))
        continue;
      const entries = project(standings.entries, write, mg.game, mg.gameId, avatar);
      const viewerHasPlayed = entries.some(
        (e) => hasScoreCredit(e, write.viewer.id) && !!e.scoreRaw,
      );
      const delta = Number(viewerHasPlayed) - Number(standings.viewerHasPlayed);
      standings = {
        ...standings,
        entries,
        viewerHasPlayed,
        viewerStreak: Math.max(0, standings.viewerStreak + delta),
      };
    }
    return standings === mg.standings ? mg : { ...mg, standings };
  });
  return { ...list, games };
}

export function withPendingScoresOnBoard(
  board: GameLeaderboardResponse,
  game: Game | undefined,
  pending: readonly PendingScore[],
): GameLeaderboardResponse {
  let entries = board.entries;
  for (const write of pending) {
    if (write.periodKey === board.periodKey && affects(write, board.gameId, game?.url)) {
      entries = project(entries, write, game, board.gameId);
    }
  }
  return entries === board.entries ? board : { ...board, entries };
}

// A share may precede even the game's creation. Keep this row out of the
// reorderable library until the server supplies a real membership and ID.
export function pendingAdditions(games: MyGame[], date: string, pending: readonly PendingScore[]) {
  const additions = new Map<
    string,
    { write: PendingScore; entry: GameStandingsEntry; unit: NonNullable<Game["scoreUnit"]> | null }
  >();
  for (const write of pending) {
    if (
      write.kind !== "post" ||
      write.periodKey !== date ||
      games.some((g) => targets(write, g.gameId, g.game.url))
    )
      continue;
    const entry = project([], write)[0];
    if (entry)
      additions.set(scoreScope(write), {
        write,
        entry,
        unit: identifyGameByUrl(write.url)?.scoreUnit ?? null,
      });
  }
  return [...additions.values()];
}
