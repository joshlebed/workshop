// Writes a just-posted score straight into the cached `GET /v1/games` list,
// so the home card shows it the moment the post lands — before, not after,
// the list is refetched. A post response that carries the game's `standings`
// (the server's own ranking, with the new row in place) replaces the card's
// block outright; an older server's response, with only the score, patches
// the viewer's row in and leaves ranking to the refetch that follows.

import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type {
  GameLeaderboardResponse,
  GameScore,
  GameStandings,
  GameStandingsEntry,
  GamesResponse,
  UpsertGameScoreResponse,
} from "@workshop/shared/games";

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
    // A re-post keeps the note on the server; an older server omits it.
    note: "note" in score ? (score.note ?? null) : (previous?.note ?? null),
  };
  return previous ? entries.map((e) => (e.userId === viewer.id ? entry : e)) : [...entries, entry];
}

/**
 * The list with the game's block for `score.gameId` brought up to date:
 * the server's `standings` when the post returned them, else the viewer's
 * row replaced by (or, on a first post of the day, extended with) the posted
 * score, keeping its rank and reactions for the refetch to settle. Untouched
 * when the game is not in the list — a share to a game posting adds — or
 * when there is no list.
 */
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
      return { ...mg, standings: { ...mg.standings, entries, viewerHasPlayed: true } };
    }),
  };
}

/**
 * The server's standings for one game and day written over that day's cached
 * board, so a post or a clear shows there at once instead of waiting on the
 * board's refetch (which a browser has been seen to skip until the tab next
 * regains focus). Poking needs a score of the viewer's own, so the board's
 * `nudges` go with it. Untouched when the board is not cached.
 */
export function writeBoardStandings(
  queryClient: QueryClient,
  gameId: string,
  standings: GameStandings,
): void {
  queryClient.setQueryData<GameLeaderboardResponse>(
    queryKeys.games.leaderboard(gameId, standings.periodKey),
    (board) => {
      if (!board) return board;
      const { nudges, ...rest } = board;
      return {
        ...rest,
        entries: standings.entries,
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
  if (posted.standings) writeBoardStandings(queryClient, posted.score.gameId, posted.standings);
  if (!viewer) return;
  if (!posted.standings) {
    const { score } = posted;
    queryClient.setQueryData<GameLeaderboardResponse>(
      queryKeys.games.leaderboard(score.gameId, score.periodKey),
      (board) => board && { ...board, entries: replaceScore(board.entries, score, viewer) },
    );
  }
  queryClient.setQueryData<GamesResponse>(queryKeys.games.mine(posted.score.periodKey), (data) =>
    applyPostedScore(data, posted.score, viewer, posted.standings),
  );
}
