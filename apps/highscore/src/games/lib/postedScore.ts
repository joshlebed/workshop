// Install confirmed results before the pending score disappears. Fix score
// and legacy posts return just the score, so rank those rows locally too.

import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  GameLeaderboardResponse,
  GameScore,
  GameStandings,
  GameStandingsEntry,
  GamesResponse,
  GlobalBest,
  UpsertGameScoreResponse,
} from "@workshop/shared/games";
import { rankEntries } from "@workshop/shared/ranking";

/** The signed-in user, as the row will name them. */
export interface PostedScoreViewer {
  id: string;
  displayName: string | null;
}

export function replaceScore(
  entries: GameStandingsEntry[],
  score: GameScore,
  viewer: PostedScoreViewer,
  fallback?: GameStandingsEntry,
): GameStandingsEntry[] {
  const previous = entries.find((e) => e.userId === viewer.id);
  // The picture version is server-authored; on a first post of the day
  // borrow it from any other row of the viewer's so the new row doesn't
  // flash initials before the refetch settles.
  const viewerRow = previous ?? fallback;
  const entry: GameStandingsEntry = {
    userId: viewer.id,
    displayName: viewer.displayName,
    avatarVersion: viewerRow?.avatarVersion ?? null,
    rank: previous?.rank ?? null,
    reactions: previous?.reactions ?? [],
    scoreRaw: score.scoreRaw,
    scoreValue: score.scoreValue,
    updatedAt: score.updatedAt,
    ...("parseStatus" in score ? { parseStatus: score.parseStatus } : {}),
    ...("scoreSummary" in score ? { scoreSummary: score.scoreSummary } : {}),
    ...("scoreSource" in score ? { scoreSource: score.scoreSource } : {}),
    ...("adjusted" in score ? { adjusted: score.adjusted } : {}),
    noteSpoiler: "note" in score ? score.noteSpoiler : previous?.noteSpoiler,
    // A re-post keeps the note on the server; an older server omits it.
    note: "note" in score ? (score.note ?? null) : (previous?.note ?? null),
  };
  return previous ? entries.map((e) => (e.userId === viewer.id ? entry : e)) : [...entries, entry];
}

/** Replace this game's standings, retaining other games and days. */
export function applyPostedScore(
  data: GamesResponse | undefined,
  score: GameScore,
  viewer: PostedScoreViewer,
  standings?: GameStandings,
): GamesResponse | undefined {
  if (!data || data.periodKey !== score.periodKey) return data;
  if (!data.games.some((g) => g.gameId === score.gameId)) return data;
  return {
    ...data,
    games: data.games.map((mg) => {
      if (mg.gameId !== score.gameId) return mg;
      if (standings && standings.periodKey === score.periodKey) return { ...mg, standings };
      const entries = replaceScore(
        mg.standings.entries,
        score,
        viewer,
        data.games.flatMap((g) => g.standings.entries).find((e) => e.userId === viewer.id),
      );
      return {
        ...mg,
        standings: {
          ...mg.standings,
          entries: rankEntries(entries, mg.game.scoreDirection),
          viewerHasPlayed: true,
          viewerStreak: mg.standings.viewerStreak + Number(!mg.standings.viewerHasPlayed),
        },
      };
    }),
  };
}

/**
 * The server's standings for one game and day written over that day's cached
 * board, so a post or a clear shows there at once instead of waiting on the
 * board's refetch (which a browser has been seen to skip until the tab next
 * regains focus). Poking needs a score of the viewer's own, so the board's
 * `nudges` go with it. Untouched when the board is not cached. The day's
 * global best comes with the same response, so a correction or a clear never
 * leaves the old one up.
 */
export function writeBoardStandings(
  queryClient: QueryClient,
  gameId: string,
  standings: GameStandings,
  globalBest?: GlobalBest,
): void {
  queryClient.setQueryData<GameLeaderboardResponse>(
    queryKeys.games.leaderboard(gameId, standings.periodKey),
    (board) => {
      if (!board) return board;
      const { nudges, ...rest } = board;
      return {
        ...rest,
        entries: standings.entries,
        ...(globalBest ? { globalBest } : {}),
        ...(nudges && standings.viewerHasPlayed ? { nudges } : {}),
      };
    },
  );
}

/**
 * `applyPostedScore` over the cached list for the score's day, and the
 * returned standings over that day's board. The list is skipped without a viewer.
 */
export function writePostedScore(
  queryClient: QueryClient,
  posted: UpsertGameScoreResponse,
  viewer: PostedScoreViewer | null,
): void {
  const { added, score, standings, globalBest } = posted;
  const key = queryKeys.games.mine(score.periodKey);
  if (standings) writeBoardStandings(queryClient, score.gameId, standings, globalBest);
  if (!viewer) return;
  if (!standings) {
    const game =
      added?.game ??
      queryClient.getQueryData<GamesResponse>(key)?.games.find((g) => g.gameId === score.gameId)
        ?.game;
    queryClient.setQueryData<GameLeaderboardResponse>(
      queryKeys.games.leaderboard(score.gameId, score.periodKey),
      (board) => {
        if (!board) return board;
        const entries = replaceScore(board.entries, score, viewer);
        return {
          ...board,
          entries: game ? rankEntries(entries, game.scoreDirection) : entries,
          ...(globalBest ? { globalBest } : {}),
        };
      },
    );
  }
  queryClient.setQueryData<GamesResponse>(key, (data) => {
    if (data && added && !data.games.some((g) => g.gameId === score.gameId)) {
      const membership = {
        ...added.userGame,
        game: added.game,
        standings: standings ?? {
          periodKey: score.periodKey,
          entries: [],
          viewerHasPlayed: true,
          viewerStreak: 1,
        },
      };
      data = { ...data, games: [...data.games, membership] };
    }
    return applyPostedScore(data, score, viewer, standings);
  });
}
