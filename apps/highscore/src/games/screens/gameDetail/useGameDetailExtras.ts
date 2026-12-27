import { hasScoreCredit } from "@workshop/shared/games";
// The game detail's extras (`/games/:id`), kept out of GameBoard
// so that screen only places them: the game read for a game outside My Games
// (with its Add), the `?challenge=<token>` banner and the pinned score with
// its Add friend. For every viewer: a link anyone mints must work for whoever
// opens it (apps/highscore/CLAUDE.md → "Game detail for any game").

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { GameDetailResponse, GameStandingsEntry } from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "../../../theme";
import { joinChallengeLink } from "../../api/challengeLinkJoin";
import { fetchChallengeLinkPreview, fetchGameDetail, gameDetailKeys } from "../../api/gameDetail";
import { addGame } from "../../api/games";
import {
  alsoPlayLine,
  challengeBannerText,
  challengeForGame,
  type PinnedAddState,
  type PinnedChallengeScore,
  pinnedAddState,
  pinnedChallengeScore,
} from "../../lib/gameDetail";

/** Load the game before projecting pending scores, even outside My Games. */
export function useGameDetail(gameId: string | undefined, token: string | null, enabled: boolean) {
  const needsDetail = !!token && !!gameId && enabled;
  const detailQuery = useQuery({
    queryKey: gameDetailKeys.detail(gameId ?? ""),
    queryFn: () => fetchGameDetail(gameId ?? "", token),
    enabled: needsDetail,
    retry: (count, e) => !(e instanceof ApiError && e.status === 404) && count < 2,
  });
  const notFound = detailQuery.error instanceof ApiError && detailQuery.error.status === 404;

  return {
    data: detailQuery.data,
    loading: needsDetail && detailQuery.isPending,
    error: needsDetail && detailQuery.isError && !notFound ? detailQuery.error : null,
    retry: () => detailQuery.refetch(),
  };
}

interface Input {
  gameId: string | undefined;
  challengeToken: string | undefined;
  token: string | null;
  viewerId: string | null;
  detail: GameDetailResponse | undefined;
  /** The game is in My Games. */
  inMyGames: boolean;
  today: string;
  /** The day the board is showing. */
  date: string;
  /** The board for `date` (empty while it loads). */
  entries: readonly GameStandingsEntry[];
}

export function useGameDetailExtras({
  gameId,
  challengeToken,
  token,
  viewerId,
  detail,
  inMyGames,
  today,
  date,
  entries,
}: Input) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  // Added from this screen: the header flips to Remove before My Games refetches.
  const [added, setAdded] = useState(false);
  const [joined, setJoined] = useState<"accepted" | "pending" | null>(null);

  // A bad, foreign or own token is ignored quietly: no error, no retry.
  // `today` is the viewer's local date, so the link's `current` (and its
  // score) follow the one rule, `isChallengeDayCurrent`.
  const challengeQuery = useQuery({
    queryKey: gameDetailKeys.challenge(challengeToken ?? "", today),
    queryFn: () => fetchChallengeLinkPreview(challengeToken ?? "", token, today),
    enabled: !!token && !!challengeToken,
    retry: false,
  });
  // Always read signed in, so an answer without `viewer` came from a session
  // that had lapsed: read again once. Until then nothing viewer-relative (the
  // pinned score's Add) is offered; the banner needs no viewer.
  const viewerRereadRef = useRef(false);
  const challengeData = challengeQuery.data;
  const refetchChallenge = challengeQuery.refetch;
  useEffect(() => {
    if (!challengeData || challengeData.viewer || viewerRereadRef.current) return;
    viewerRereadRef.current = true;
    void refetchChallenge();
  }, [challengeData, refetchChallenge]);
  const challenge = challengeForGame(challengeData, gameId ?? "", viewerId);

  const viewerPosted = entries.some(
    (e) => hasScoreCredit(e, viewerId) && e.scoreRaw != null && e.scoreRaw.length > 0,
  );
  const boardIds = useMemo(
    () => new Set(entries.flatMap((e) => [e.userId, ...(e.playedWith ?? []).map((p) => p.userId)])),
    [entries],
  );
  const challengerOnBoard = challenge ? boardIds.has(challenge.challenger.userId) : false;

  const banner = challengeBannerText({ challenge, date, today, viewerPosted });
  const pinnedState: PinnedAddState | null = challenge ? pinnedAddState(challenge, joined) : null;
  const pinned: PinnedChallengeScore | null =
    pinnedState === "accepted"
      ? null
      : pinnedChallengeScore({ challenge, date, today, challengerOnBoard });

  const alsoPlay =
    !inMyGames && !added && detail ? alsoPlayLine(detail.friendsWithGame, boardIds) : null;

  const addMutation = useMutation({
    mutationFn: (url: string) => addGame(url, token),
    onSuccess: async (data) => {
      haptics.medium();
      setAdded(true);
      showToast({ message: `Added ${data.game.title}`, tone: "success" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.games.mine(today) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.games.discovery() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.games.catalog }),
      ]);
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't add that game."), tone: "danger" });
    },
  });

  const joinMutation = useMutation({
    mutationFn: () => joinChallengeLink(challengeToken ?? "", token),
    onSuccess: async (data) => {
      haptics.medium();
      setJoined(data.status);
      const name = challenge?.challenger.displayName?.trim();
      showToast({
        message:
          data.status === "accepted"
            ? name
              ? `You and ${name} are friends`
              : "You're friends now"
            : name
              ? `Friend request sent to ${name}`
              : "Friend request sent",
        tone: "success",
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.friends.all }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.games.leaderboard(gameId ?? "", date),
        }),
        queryClient.invalidateQueries({ queryKey: gameDetailKeys.challenge(challengeToken ?? "") }),
      ]);
    },
    onError: (e) => {
      const name = challenge?.challenger.displayName?.trim() || "them";
      showToast({ message: errorMessage(e, `Couldn't add ${name}`), tone: "danger" });
    },
  });

  return {
    /** In My Games, or added from here a moment ago. */
    inLibrary: inMyGames || added,
    addPending: addMutation.isPending,
    onAdd: (url: string) => addMutation.mutate(url),
    alsoPlay,
    banner,
    pinned,
    pinnedRequested: pinnedState === "pending",
    joinPending: joinMutation.isPending,
    onJoin: () => joinMutation.mutate(),
  };
}
