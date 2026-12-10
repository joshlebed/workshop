// Games home (G1b, issue #284) — THE main page of the Games tab: My Games in
// my order, each rendered as a today's-leaderboard card (shared
// `StandingsCard`, same chrome as the Lists surface's leaderboard view).
//
// Solo a card shows just you; the standings array fills in as friends land
// (G2a already widens `GET /v1/games` to viewer ∪ friends — this screen just
// renders whatever the entries contain). The play→paste loop mirrors the
// Lists surface: Play opens the game and arms a paste-on-return prompt
// (`useReturnToPaste`, scope "games"); pasting posts to *today's* bucket.
//
// Empty state is the friends-first onboarding (G3, #293) — `GamesOnboarding`
// pushes "Add friends" when you have none, or your friends' games as one-tap
// suggestions when you do. The home card list itself stays purely your own
// games. Pokes v2 viewers (`usePokesV2`) get the "Add more games" card under
// the list instead, and that card alone as the empty home
// (`games/AddMoreGamesCard.tsx`).
//
// One floating pink "+" (`HomeActionBar`) opens the post screen (`/share`),
// which recognises the game from the pasted text and posts to today. Adding a
// game (`/games/add`, see `games/AddGame.tsx`) is the "Add game" row at the
// top of that screen's game list. The button is hidden on the empty state,
// whose onboarding card owns those actions.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { createFriendInvite, fetchFriends } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type {
  DiscoveryGame,
  Game,
  GameStandingsEntry,
  GamesResponse,
  MyGame,
} from "@workshop/shared/games";
import { formatScoreValue } from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { type Href, useRouter } from "expo-router";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppUpdateBanner } from "../../components/AppUpdateBanner";
import { HomeHeaderActions, homeHeaderActionsMinWidth } from "../../components/HomeHeaderActions";
import { FEEDBACK_BUTTON_HEIGHT, FeedbackButton } from "../../feedback/FeedbackButton";
import { usePullRefresh } from "../../hooks/usePullRefresh";
import { usePokesV2 } from "../../lib/pokesV2";
import {
  Button,
  EmptyState,
  HomeHeader,
  homeHeaderIcon,
  PixelIcon,
  Screen,
  tokens,
  useToast,
} from "../../theme";
import {
  addGame,
  createGameShareLink,
  fetchGameDiscovery,
  fetchMyGames,
  moveGame,
  setGameScoreSpec,
  upsertGameScore,
} from "../api/games";
import { DayPicker } from "../components/DayPicker";
import { FixScoreSheet, type FixScoreTarget } from "../components/FixScoreSheet";
import {
  HOME_ACTION_DISC_CENTER,
  HomeActionBar,
  homeActionBarListInset,
} from "../components/HomeActionBar";
import { ShareAnnouncementCard } from "../components/ShareAnnouncementCard";
import { StandingsCard, type StandingsRow } from "../components/StandingsCard";
import { usePendingNudges } from "../hooks/usePendingNudges";
import { usePokeSender } from "../hooks/usePokeSender";
import { usePostedScoreNotice } from "../hooks/usePostedScoreNotice";
import { useReturnToPaste } from "../hooks/useReturnToPaste";
import { askScoreDirection } from "../lib/askScoreDirection";
import { addMoreGamesSize } from "../lib/gameDetail";
import { challengeShareScore, friendName, homePokeHandsShown, pokeRowStatus } from "../lib/nudges";
import { withPendingNudgesOnGames } from "../lib/pendingNudges";
import { writePostedScore } from "../lib/postedScore";
import { prewarmGameShareCard } from "../lib/prewarmShareCard";
import { neighborsForOrderedReorder } from "../lib/reorder";
import { scoreLineLabel } from "../lib/scoreCheck";
import { isGameReteachable, specForGame } from "../lib/scoreSpecs";
import { buildTodaysGameScoresSummary, summarizeGameScoreBody } from "../lib/scoresSummary";
import { copyToClipboard, shareOrCopyLink } from "../lib/share";
import { teachAfterPost, teachOutcomeMessage } from "../lib/teachAfterPost";
import { useGameRecognizers } from "../lib/useGameRecognizers";
import { type ScorePostExtras, useTeachAvailable } from "../lib/useScoreCheck";
import { useGamesRuntime } from "../runtime";
import { useViewDay } from "../state/viewDay";
import { GameScorePasteSheet, type TaughtScoreSpec } from "./GameScorePasteSheet";
import { AddMoreGamesCard, EmptyGamesHome } from "./games/AddMoreGamesCard";
import { GameCardList } from "./games/GameCardList";
import { GamesOnboarding } from "./games/GamesOnboarding";
import type { GameReorderEvent } from "./games/gameCardListProps";

function hasScore(entry: GameStandingsEntry): boolean {
  return entry.scoreRaw != null && entry.scoreRaw.length > 0;
}

export interface GamesHomeProps {
  headerLeft?: ReactNode;
  headerTrailing?: ReactNode;
}

export function GamesHome({ headerLeft = null, headerTrailing = null }: GamesHomeProps) {
  const { token, user, routes } = useGamesRuntime();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { showToast, registerBottomInset } = useToast();
  const notifyPosted = usePostedScoreNotice();
  const livePoll = useLivePollingInterval();
  // The root SafeAreaView only pads the top edge; the action bar clears the
  // home indicator itself.
  const insets = useSafeAreaInsets();

  const { today: todayKey, viewDate, setViewDate } = useViewDay();
  // Pokes v2 (admins until the switch): the new header (calendar, inbox,
  // avatar), the "Add more games" card under the list and, with no games, as
  // the whole empty home. Everyone else keeps today's.
  const pokesV2 = usePokesV2();
  const gamesKey = queryKeys.games.mine(todayKey);

  // The header day picker re-dates every card's standings. The home play→paste loop
  // stays pinned to `todayKey`; only the displayed standings follow
  // `viewDate`. Posting to a past day lives on the per-game board. The
  // selection is shared with each game board (state/viewDay.tsx), so paging
  // days over there leaves home on the same day when you come back.
  const viewingToday = viewDate === todayKey;

  // Teach v2: "Fix score" on my own unread row, and the direction control in
  // the per-game board. Both are absent for an account without the capability.
  const teachAvailable = useTeachAvailable();
  const pokes = usePokeSender();
  const [fixTarget, setFixTarget] = useState<FixScoreTarget | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  // The copy-scores recap appends a per-day "play with me" link (`/g/:token`),
  // distinct from the friend-invite link the empty-state "Add friends" CTA uses.
  const [scoreShareUrl, setScoreShareUrl] = useState<string | null>(null);
  const [copyingScores, setCopyingScores] = useState(false);
  // Track in-flight + completed one-tap discovery adds by game id so each row
  // can show its own spinner / "✓ Added" pill (one mutation, many rows).
  const [addingDiscoveryIds, setAddingDiscoveryIds] = useState<string[]>([]);
  const [addedDiscoveryIds, setAddedDiscoveryIds] = useState<string[]>([]);

  const pendingNudges = usePendingNudges();
  const gamesQuery = useQuery({
    queryKey: gamesKey,
    queryFn: () => fetchMyGames(todayKey, token),
    enabled: !!token,
    refetchInterval: livePoll,
    // A poke still out shows as sent (`lib/pendingNudges.ts`).
    select: (list) => withPendingNudgesOnGames(list, pendingNudges),
  });
  const pull = usePullRefresh(() => gamesQuery.refetch());
  const myGames = gamesQuery.data?.games ?? [];
  const isEmpty = !gamesQuery.isPending && !gamesQuery.isError && myGames.length === 0;
  const openAddGame = () => router.push(routes.addGame as Href);
  // Keeps this device's recognizers fresh, so the next share — often a cold
  // start straight into the share flow — is recognized with no request.
  const myGameIds = useMemo(
    () => (gamesQuery.data ? new Set(gamesQuery.data.games.map((g) => g.gameId)) : null),
    [gamesQuery.data],
  );
  useGameRecognizers(myGameIds);
  // The bar floats over the list, so the list pads its tail to clear it and
  // toasts lift above it while this screen is mounted.
  const barVisible = !gamesQuery.isPending && !isEmpty;
  const listInset = homeActionBarListInset(insets.bottom);
  useEffect(() => {
    if (!barVisible) return;
    return registerBottomInset(listInset);
  }, [barVisible, listInset, registerBottomInset]);

  // Standings for the selected day. When viewing today this shares the
  // today-pinned query's key, so it costs nothing extra; it only does work
  // once the rail points at a past day.
  const viewQuery = useQuery({
    queryKey: queryKeys.games.mine(viewDate),
    queryFn: () => fetchMyGames(viewDate, token),
    enabled: !!token,
    refetchInterval: viewingToday ? livePoll : false,
  });
  const viewStandings = useMemo(() => {
    const byGameId = new Map<string, MyGame["standings"]>();
    for (const g of viewQuery.data?.games ?? []) byGameId.set(g.gameId, g.standings);
    return byGameId;
  }, [viewQuery.data]);

  // Friends drive which empty-state variant shows; discovery powers the
  // friends-but-no-games suggestions. Both only matter while the home is
  // empty — the Add-game screen fetches its own.
  const friendsQuery = useQuery({
    queryKey: queryKeys.friends.all,
    queryFn: () => fetchFriends(token),
    enabled: !!token && isEmpty && !pokesV2,
    refetchInterval: livePoll,
  });
  const friends = friendsQuery.data?.friends ?? [];

  // Same key/shape as the Add-game screen's friends-only list (`includeOwned`), so
  // the two share one cache entry; the empty state has no owned games anyway.
  const discoveryQuery = useQuery({
    queryKey: queryKeys.games.discovery(),
    queryFn: () => fetchGameDiscovery(token, { includeOwned: true }),
    enabled: !!token && isEmpty && !pokesV2,
    refetchInterval: livePoll,
  });
  const discovery = discoveryQuery.data?.games ?? [];

  // One-tap add of an empty-state discovery suggestion. Keeps the onboarding
  // card open so the user can add several; the row flips to "✓ Added".
  const addDiscoveryMutation = useMutation({
    mutationFn: (game: DiscoveryGame) => addGame(game.game.url, token),
    onMutate: (game) => {
      setAddingDiscoveryIds((ids) => [...ids, game.game.id]);
    },
    onSuccess: async (_data, game) => {
      haptics.medium();
      setAddedDiscoveryIds((ids) => (ids.includes(game.game.id) ? ids : [...ids, game.game.id]));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: gamesKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.games.discovery() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.games.catalog }),
      ]);
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't add that game."), tone: "danger" });
    },
    onSettled: (_data, _e, game) => {
      setAddingDiscoveryIds((ids) => ids.filter((id) => id !== game.game.id));
    },
  });

  // Empty-state "Add friends": mint a share-link invite and hand it to the
  // system share sheet (native) / clipboard (web) — same machinery as the
  // Friends screen.
  const inviteMutation = useMutation({
    mutationFn: () => createFriendInvite(token),
    onSuccess: async (data) => {
      haptics.medium();
      setInviteUrl(data.url);
      const result = await shareOrCopyLink(data.url);
      if (result === "copied") {
        showToast({ message: "Invite link copied", tone: "success" });
      } else if (result === "failed") {
        showToast({ message: "Couldn't copy — copy the link below manually.", tone: "danger" });
      }
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't create an invite link."), tone: "danger" });
    },
  });

  const onCopyInvite = async () => {
    if (!inviteUrl) return;
    const result = await shareOrCopyLink(inviteUrl);
    if (result === "copied") showToast({ message: "Invite link copied", tone: "success" });
  };

  const onCopyScores = async () => {
    const selfId = user?.id ?? null;
    const preview = buildTodaysGameScoresSummary({
      shareUrl: "",
      games: myGames,
      selfId,
      dateKey: todayKey,
    });
    if (!preview) {
      showToast({
        message: "No scores from you today yet. Post one to share a recap.",
        tone: "default",
      });
      return;
    }

    try {
      setCopyingScores(true);
      let url = scoreShareUrl;
      if (!url) {
        const link = await createGameShareLink(token);
        url = link.url;
        setScoreShareUrl(url);
        prewarmGameShareCard(url);
      }
      const summary = buildTodaysGameScoresSummary({
        shareUrl: url,
        games: myGames,
        selfId,
        dateKey: todayKey,
      });
      if (!summary) return;
      const ok = await copyToClipboard(summary);
      if (ok) haptics.light();
      showToast({
        message: ok ? "Today's scores copied to clipboard" : "Couldn't copy to clipboard",
        tone: ok ? "success" : "danger",
      });
    } catch (e) {
      showToast({ message: errorMessage(e, "Couldn't create a share link."), tone: "danger" });
    } finally {
      setCopyingScores(false);
    }
  };

  const moveMutation = useMutation<
    { position: number | null; rebalanced: boolean },
    Error,
    { gameId: string; beforeGameId: string | null; afterGameId: string | null; toIndex: number },
    { previous?: GamesResponse }
  >({
    mutationFn: ({ gameId, beforeGameId, afterGameId }) =>
      moveGame(gameId, { beforeGameId, afterGameId }, token),
    onMutate: async ({ gameId, toIndex }) => {
      await queryClient.cancelQueries({ queryKey: gamesKey });
      const previous = queryClient.getQueryData<GamesResponse>(gamesKey);
      if (previous) {
        const fromIndex = previous.games.findIndex((g) => g.gameId === gameId);
        if (fromIndex >= 0) {
          const next = previous.games.slice();
          const [moved] = next.splice(fromIndex, 1);
          if (moved) {
            next.splice(toIndex, 0, moved);
            queryClient.setQueryData<GamesResponse>(gamesKey, { ...previous, games: next });
          }
        }
      }
      return previous ? { previous } : {};
    },
    onError: (e, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(gamesKey, ctx.previous);
      showToast({ message: errorMessage(e, "Couldn't move that game."), tone: "danger" });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: gamesKey });
    },
  });

  // Play-then-paste loop, scoped to the Games surface so a pending play
  // armed here never pops the Lists surface's sheet (and vice versa).
  const hasMyScore = useCallback(
    (gameId: string) =>
      myGames.find((g) => g.gameId === gameId)?.standings.viewerHasPlayed ?? false,
    [myGames],
  );
  const { promptItemId, markPlaying, dismiss } = useReturnToPaste({
    todayKey,
    hasScoreForItem: hasMyScore,
    scope: "games",
  });
  const pasteTarget: Game | null =
    (promptItemId ? myGames.find((g) => g.gameId === promptItemId)?.game : null) ?? null;

  const upsertMutation = useMutation({
    // `taught` (the tap-the-score flow, see GameScorePasteSheet) stores the
    // learned parser on the game first, so this very post parses with it.
    // `extras` is the teach v2 equivalent: the pick rides on the post itself.
    mutationFn: async ({
      game,
      scoreRaw,
      taught,
      extras,
      note,
    }: {
      game: Pick<Game, "id" | "title">;
      scoreRaw: string;
      taught?: TaughtScoreSpec;
      extras?: ScorePostExtras;
      /** The optional note from the paste sheet's note field. */
      note?: string;
    }) => {
      if (taught) await setGameScoreSpec(game.id, taught, token);
      return upsertGameScore(
        game.id,
        {
          periodKey: todayKey,
          scoreRaw,
          entrySource: "paste",
          ...extras?.body,
          ...(note ? { note } : {}),
        },
        token,
      );
    },
    onSuccess: async (data, { game, scoreRaw, extras }) => {
      haptics.medium();
      dismiss();
      // The card shows the server's standings from the response at once; the
      // refetch behind it only confirms them.
      writePostedScore(queryClient, data, user);
      notifyPosted({
        result: data,
        gameId: game.id,
        periodKey: todayKey,
        scoreRaw,
        today: todayKey,
        posted: "Score posted",
      });
      const refresh = () =>
        Promise.all([
          queryClient.invalidateQueries({ queryKey: gamesKey }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.games.leaderboard(game.id, todayKey),
          }),
        ]);
      void refresh();
      // A pick that can teach the game does so after the post has landed:
      // the score is already saved whatever comes of it.
      const taught = await teachAfterPost({
        gameId: game.id,
        periodKey: todayKey,
        hint: data.teach,
        scoreDirection: extras?.scoreDirection ?? null,
        askDirection: askScoreDirection(game.title),
        token,
      });
      if (taught) {
        // A taught game reads texts differently: cached previews are stale.
        await Promise.all([
          refresh(),
          queryClient.invalidateQueries({ queryKey: ["game-score-check"] }),
        ]);
      }
      const message = teachOutcomeMessage(taught, game.title);
      if (message) showToast({ message, tone: "success" });
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't save score"), tone: "danger" });
    },
  });

  const onReorder = ({ fromIndex, toIndex }: GameReorderEvent) => {
    const neighbors = neighborsForOrderedReorder(myGames, fromIndex, toIndex);
    if (!neighbors) return;
    const moved = myGames[fromIndex];
    if (!moved) return;
    moveMutation.mutate({
      gameId: moved.gameId,
      beforeGameId: neighbors.before?.gameId ?? null,
      afterGameId: neighbors.after?.gameId ?? null,
      toIndex,
    });
  };

  const renderCard = useCallback(
    (mg: MyGame, isDragging: boolean, onLongPressBody?: () => void) => {
      // Standings follow the rail's selected day; the game list itself (which
      // games, what order) stays the today-pinned canonical My Games.
      const standings = viewStandings.get(mg.gameId);
      const entries = (standings?.entries ?? []).filter(hasScore);
      // Pokes v2: hands once I've posted this game today; the allowance is
      // only on today's list, so a past day never shows them.
      const pokeAllowance = gamesQuery.data?.nudges;
      const posted = mg.standings.viewerHasPlayed;
      const hands = homePokeHandsShown({
        v2: pokesV2,
        viewingToday,
        viewerPosted: posted,
        allowance: pokeAllowance,
      });
      const rows: StandingsRow[] = entries.map((entry) => {
        const scoreLine = scoreLineLabel(entry, mg.game, teachAvailable);
        return {
          userId: entry.userId,
          displayName: entry.displayName,
          avatarUrl: userAvatarImageUrl(entry.userId, entry.avatarVersion),
          rank: entry.rank,
          body: summarizeGameScoreBody(mg.game, entry),
          scoreValue: entry.scoreValue,
          scoreUnit: mg.game.scoreUnit ?? null,
          ...(entry.adjusted ? { adjusted: true } : {}),
          ...(scoreLine ? { picked: scoreLine } : {}),
          ...(entry.note ? { note: entry.note } : {}),
          ...(hands && entry.userId !== user?.id
            ? {
                poke: {
                  status: pokeRowStatus(pokeAllowance, mg.nudgedUserIds, entry.userId),
                  challenged: mg.challengedUserIds?.includes(entry.userId) ?? false,
                  pending: pokes.isSettingUp(mg.gameId, entry.userId),
                  onPress: () =>
                    pokes.send(
                      {
                        gameId: mg.gameId,
                        periodKey: todayKey,
                        userId: entry.userId,
                        name: friendName(entry.displayName),
                      },
                      pokeAllowance,
                    ),
                },
              }
            : {}),
          // Only the poster sees "Fix score", and only on a score nothing read.
          ...(teachAvailable && entry.userId === user?.id && entry.parseStatus === "failed"
            ? {
                onFix: () =>
                  setFixTarget({
                    gameId: mg.gameId,
                    gameTitle: mg.game.title,
                    periodKey: viewDate,
                    scoreRaw: entry.scoreRaw ?? "",
                  }),
              }
            : {}),
        };
      });
      return (
        <StandingsCard
          key={mg.gameId}
          cardId={mg.gameId}
          title={mg.game.title}
          coverGameId={mg.gameId}
          coverGlyph="🎮"
          accent={tokens.accent.default}
          isDragging={isDragging}
          // Streak rides on the today-pinned `mg` (not the rail's viewed day) so
          // the flame always reflects today's run — a stable "play today" nudge.
          streak={mg.standings.viewerStreak}
          rows={rows}
          selfId={user?.id ?? null}
          loading={!viewingToday && viewQuery.isPending}
          emptyFaces={[]}
          // The home Play pill is a today-only nudge — past days are read-only
          // here (post a past day from the per-game board), so it hides
          // off-today.
          showCta={viewingToday}
          played={mg.standings.viewerHasPlayed}
          // Hand the rail's day to the board so "Yesterday" stays selected
          // when drilling in from a past-day view.
          onPressBody={() => router.push(routes.game(mg.gameId, viewDate) as Href)}
          {...(onLongPressBody ? { onLongPressBody } : {})}
          onPlay={() => markPlaying({ id: mg.gameId, url: mg.game.url })}
          {...(pokesV2 && posted
            ? {
                onPoke: () => {
                  const mine = mg.standings.entries.find((e) => e.userId === user?.id);
                  pokes.openMenu({
                    gameId: mg.gameId,
                    gameTitle: mg.game.title,
                    periodKey: todayKey,
                    score: challengeShareScore(
                      mine ? summarizeGameScoreBody(mg.game, mine) : null,
                      mine?.scoreValue != null
                        ? formatScoreValue(mine.scoreValue, mg.game.scoreUnit)
                        : null,
                    ),
                  });
                },
              }
            : {})}
        />
      );
    },
    [
      pokesV2,
      pokes,
      gamesQuery.data?.nudges,
      todayKey,
      user?.id,
      teachAvailable,
      router,
      markPlaying,
      viewStandings,
      viewDate,
      viewingToday,
      viewQuery.isPending,
      routes.game,
    ],
  );

  return (
    <Screen style={styles.root} testID="games-home">
      <HomeHeader
        left={headerLeft}
        // calendar + copy + friends at 28 each, the avatar at 32
        rightMinWidth={
          pokesV2
            ? homeHeaderActionsMinWidth(!isEmpty)
            : (isEmpty ? 2 : 3) * homeHeaderIcon.minWidth + 32
        }
        right={
          pokesV2 ? (
            <HomeHeaderActions
              inboxUnread={gamesQuery.data?.inboxUnread}
              calendar={
                isEmpty ? null : (
                  <DayPicker selectedDate={viewDate} today={todayKey} onSelectDate={setViewDate} />
                )
              }
            />
          ) : (
            <>
              {isEmpty ? null : (
                <DayPicker selectedDate={viewDate} today={todayKey} onSelectDate={setViewDate} />
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Copy today's scores to clipboard"
                onPress={onCopyScores}
                disabled={copyingScores}
                testID="games-copy-scores"
                hitSlop={8}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                  styles.headerIconBtn,
                  (pressed || hovered) && styles.headerIconBtnHover,
                  copyingScores && styles.headerIconBtnDisabled,
                ]}
              >
                {copyingScores ? (
                  <ActivityIndicator size="small" color={tokens.text.primary} />
                ) : (
                  <PixelIcon name="copy" size={24} color={tokens.text.secondary} />
                )}
              </Pressable>
              {headerTrailing}
            </>
          )
        }
      />

      <AppUpdateBanner />
      <ShareAnnouncementCard hasGames={gamesQuery.data ? myGames.length > 0 : undefined} />

      <View style={styles.body}>
        {gamesQuery.isPending ? (
          <View style={styles.center}>
            <ActivityIndicator color={tokens.accent.default} />
          </View>
        ) : gamesQuery.isError ? (
          <View style={styles.center}>
            <EmptyState
              title="Couldn't load your games"
              description={errorMessage(gamesQuery.error)}
              action={
                <Button label="Retry" variant="secondary" onPress={() => gamesQuery.refetch()} />
              }
            />
          </View>
        ) : isEmpty && pokesV2 ? (
          <EmptyGamesHome onAddGame={openAddGame} />
        ) : isEmpty ? (
          <GamesOnboarding
            friendsLoading={friendsQuery.isLoading}
            hasFriends={friends.length > 0}
            discovery={discovery}
            discoveryLoading={discoveryQuery.isLoading}
            invitePending={inviteMutation.isPending}
            inviteUrl={inviteUrl}
            onAddFriends={() => inviteMutation.mutate()}
            onCopyInvite={onCopyInvite}
            onAddByUrl={() => router.push(routes.addGame as Href)}
            onAddDiscovery={(game) => addDiscoveryMutation.mutate(game)}
            addingGameIds={addingDiscoveryIds}
            addedGameIds={addedDiscoveryIds}
          />
        ) : (
          <GameCardList
            games={myGames}
            renderCard={renderCard}
            onReorder={onReorder}
            refreshing={pull.refreshing}
            onRefresh={pull.onRefresh}
            bottomInset={listInset}
            footer={
              pokesV2 ? (
                <AddMoreGamesCard size={addMoreGamesSize(myGames.length)} onPress={openAddGame} />
              ) : null
            }
          />
        )}
      </View>

      {/* The one write, always reachable, one-handed: post a score (adding
          games lives at the top of that screen's list). Hidden on the empty
          state — the onboarding card owns those actions there. */}
      {barVisible ? (
        <HomeActionBar
          insetBottom={insets.bottom}
          onPress={() => router.push(routes.share as Href)}
        />
      ) : null}

      {/* Opposite corner from the "+", centred on its disc. */}
      <FeedbackButton lift={HOME_ACTION_DISC_CENTER - FEEDBACK_BUTTON_HEIGHT / 2} />

      <GameScorePasteSheet
        item={pasteTarget}
        userName={user?.displayName ?? null}
        userAvatarUrl={user?.avatarUrl ?? null}
        pending={upsertMutation.isPending}
        spec={pasteTarget ? specForGame(pasteTarget) : null}
        // Admins can re-teach a game that already parses; everyone else only
        // gets the teach chips on a game's first paste (no spec yet). Registry
        // games are read-only for all (mirrors the backend score-spec gate).
        canReteach={!!user?.isAdmin && pasteTarget != null && isGameReteachable(pasteTarget)}
        // The old tap-the-score teach writes a spec; the server refuses that
        // over a game that already has parse code (taught some other way), so
        // it is only offered where it can succeed.
        {...(pasteTarget && (!pasteTarget.hasParser || user?.isAdmin)
          ? {
              onTeach: (game: Game, scoreRaw: string, taught: TaughtScoreSpec, note?: string) =>
                upsertMutation.mutate({ game, scoreRaw, taught, ...(note ? { note } : {}) }),
            }
          : {})}
        periodKey={todayKey}
        onSubmit={(game, scoreRaw, extras, note) =>
          upsertMutation.mutate({
            game,
            scoreRaw,
            ...(extras ? { extras } : {}),
            ...(note ? { note } : {}),
          })
        }
        onPostToOther={(other, scoreRaw, note) => {
          // The warning named a game; post there instead. A game outside My
          // Games is added by the post itself.
          upsertMutation.mutate({
            game: other,
            scoreRaw,
            ...(note ? { note } : {}),
            ...(pasteTarget
              ? {
                  extras: {
                    body: { wrongGame: { gameId: pasteTarget.id, choice: "there" } },
                    scoreDirection: null,
                  },
                }
              : {}),
          });
        }}
        onClose={dismiss}
      />

      <FixScoreSheet target={fixTarget} today={todayKey} onClose={() => setFixTarget(null)} />
      {pokes.sheets}
    </Screen>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: tokens.bg.canvas,
    paddingTop: tokens.space.lg,
  },
  body: { flex: 1 },
  headerIconBtn: { ...homeHeaderIcon, borderRadius: tokens.radius.sm },
  headerIconBtnHover: { backgroundColor: tokens.bg.elevated },
  headerIconBtnDisabled: { opacity: 0.6 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: tokens.space.lg,
  },
});
