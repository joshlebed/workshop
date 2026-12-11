// Pokes v2's parts of the game detail (`/games/:id`), kept out of GameBoard
// so that screen only places them: the game read for a game outside My Games
// (with its Add), the `?challenge=<token>` banner and the pinned score with
// its Add friend. Not gated by the viewer (docs/highscore-pokes-v2.md, "The
// gate"): a link an admin mints must work for whoever opens it.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { GameStandingsEntry } from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "../../../theme";
import {
  fetchChallengeLinkPreview,
  fetchGameDetail,
  gameDetailKeys,
  joinChallengeLink,
} from "../../api/gameDetail";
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

interface Input {
  gameId: string | undefined;
  challengeToken: string | undefined;
  token: string | null;
  viewerId: string | null;
  /** My Games has loaded (so "not in it" is known). */
  myGamesReady: boolean;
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
  myGamesReady,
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

  const needsDetail = !!token && !!gameId && myGamesReady && !inMyGames;
  const detailQuery = useQuery({
    queryKey: gameDetailKeys.detail(gameId ?? ""),
    queryFn: () => fetchGameDetail(gameId ?? "", token),
    enabled: needsDetail,
    retry: (count, e) => !(e instanceof ApiError && e.status === 404) && count < 2,
  });
  const notFound = detailQuery.error instanceof ApiError && detailQuery.error.status === 404;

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
    (e) => e.userId === viewerId && e.scoreRaw != null && e.scoreRaw.length > 0,
  );
  const challengerOnBoard = challenge
    ? entries.some((e) => e.userId === challenge.challenger.userId)
    : false;

  const banner = challengeBannerText({ challenge, date, today, viewerPosted });
  const pinnedState: PinnedAddState | null = challenge ? pinnedAddState(challenge, joined) : null;
  const pinned: PinnedChallengeScore | null =
    pinnedState === "accepted"
      ? null
      : pinnedChallengeScore({ challenge, date, today, challengerOnBoard });

  const boardIds = useMemo(() => new Set(entries.map((e) => e.userId)), [entries]);
  const alsoPlay =
    !inMyGames && !added && detailQuery.data
      ? alsoPlayLine(detailQuery.data.friendsWithGame, boardIds)
      : null;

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
    /** The game when it is not in My Games (null while loading or on a 404). */
    detailGame: detailQuery.data?.game ?? null,
    detailLoading: needsDetail && detailQuery.isPending,
    detailError: needsDetail && detailQuery.isError && !notFound ? detailQuery.error : null,
    retryDetail: () => detailQuery.refetch(),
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
