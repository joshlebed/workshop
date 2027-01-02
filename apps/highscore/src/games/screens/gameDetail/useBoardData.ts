// What the game page reads. The cache holds only what the server said: pending
// scores and pokes are laid over it in `select` (`lib/pendingScores.ts`,
// `lib/pendingNudges.ts`), so a poll never undoes a tap and a failed write
// needs no undo.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type { GamesResponse } from "@workshop/shared/games";
import { useIsFocused } from "expo-router";
import { fetchGameLeaderboard, fetchMyGames } from "../../api/games";
import { awaitingAcceptance } from "../../components/ScoreInvites";
import { usePendingNudges } from "../../hooks/usePendingNudges";
import { usePendingScores } from "../../hooks/useScoreWrite";
import { boardPhase } from "../../lib/gameDetail";
import { withPendingNudgesOnBoard } from "../../lib/pendingNudges";
import { withPendingScoresOnBoard, withPendingScoresOnGames } from "../../lib/pendingScores";
import { useGamesRuntime } from "../../runtime";
import { useGameDetail } from "./useGameDetailExtras";

export function useBoardData({
  gameId,
  today,
  date,
}: {
  gameId: string | undefined;
  today: string;
  /** The day the board is showing. */
  date: string;
}) {
  const { token } = useGamesRuntime();
  const queryClient = useQueryClient();
  const pendingScores = usePendingScores();

  // The game row (title / URL) comes from the My Games query when it is in
  // My Games (home cards put it in cache); any other game is read on its own
  // (`GET /v1/games/:id`) and shows with an Add.
  const myGames = useQuery({
    queryKey: queryKeys.games.mine(today),
    queryFn: () => fetchMyGames(today, token),
    select: (list) => withPendingScoresOnGames(list, pendingScores),
    enabled: !!token,
  });
  const myGame = myGames.data?.games.find((g) => g.gameId === gameId);
  const detail = useGameDetail(gameId, token, myGames.isSuccess && !myGame);
  const game = myGame?.game ?? detail.data?.game;

  const pendingNudges = usePendingNudges();
  const focused = useIsFocused();
  const livePoll = useLivePollingInterval();
  const board = useQuery({
    // A friend may already have this board open when the invitation arrives.
    refetchInterval: (query) => {
      if (!focused || date !== today) return false;
      return query.state.data?.entries.some(awaitingAcceptance) ? 6000 : livePoll;
    },
    queryKey: queryKeys.games.leaderboard(gameId ?? "", date),
    queryFn: () => fetchGameLeaderboard(gameId ?? "", date, token),
    enabled: !!token && !!gameId,
    // Opening a just-posted game should not wait on a cold board read.
    placeholderData: () => {
      const standings = queryClient
        .getQueryData<GamesResponse>(queryKeys.games.mine(date))
        ?.games.find((g) => g.gameId === gameId)?.standings;
      return gameId && standings
        ? { gameId, periodKey: date, entries: standings.entries }
        : undefined;
    },
    select: (data) =>
      withPendingScoresOnBoard(withPendingNudgesOnBoard(data, pendingNudges), game, pendingScores),
  });

  return {
    myGames,
    /** The game in My Games, or undefined when it is not there. */
    myGame,
    detail,
    game,
    board,
    entries: board.data?.entries ?? [],
    pendingScores,
    phase: boardPhase({
      games: {
        isPending: myGames.isPending,
        isError: myGames.isError,
        hasData: !!myGames.data,
      },
      detail: { loading: detail.loading, failed: !!detail.error },
      hasGame: !!game,
    }),
  };
}
