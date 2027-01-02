import { hasScoreCredit } from "@workshop/shared/games";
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
// The "Add more games" card sits under the list, and that card alone is the
// empty home (`games/AddMoreGamesCard.tsx`). The header's right side is
// `HomeHeaderActions` (inbox, avatar).
//
// "Trying today" sits above the cards after Play on a game outside My Games, until
// it is added or the day ends (`games/TrialRow.tsx`, `state/trialGame.ts`).
//
// The list is read-only. Reordering and removing live in Manage library
// (`/games/manage`, `ManageLibrary.tsx`), reached from the library row pinned
// above the list (`games/LibraryBar.tsx`) or by holding a card, which opens it
// at that game.
//
// One floating pink "+" (`HomeActionBar`) opens the post screen (`/share`),
// which recognises the game from the pasted text and posts to today. Adding a
// game (`/games/add`, see `games/AddGame.tsx`) is that screen's "Add games".
// The button is hidden on the empty home, whose card owns that action. A wide
// window has a sidebar instead, with Add games and Manage library under the
// days (`games/HomeSidebarLinks.tsx`).

import { useQuery } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type { Game, GameStandingsEntry, HomeGame } from "@workshop/shared/games";
import { formatScoreValue } from "@workshop/shared/games";
import { type Href, useIsFocused, useRouter } from "expo-router";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScoreSuggestion } from "../../clipboard/ScoreSuggestion";
import { useExperiment } from "../../clipboard/useExperiment";
import { AppUpdateBanner } from "../../components/AppUpdateBanner";
import { HomeHeaderActions, homeHeaderActionsMinWidth } from "../../components/HomeHeaderActions";
import { FEEDBACK_BUTTON_HEIGHT, FeedbackButton } from "../../feedback/FeedbackButton";
import { ReportSheet, type ReportTarget } from "../../moderation/ReportSheet";
import {
  Button,
  EmptyState,
  HomeHeader,
  ScoreLayout,
  Screen,
  tokens,
  useScreenLayout,
  useToast,
} from "../../theme";
import { fetchMyGames } from "../api/games";
import { DayPicker } from "../components/DayPicker";
import { FixScoreSheet, type FixScoreTarget } from "../components/FixScoreSheet";
import {
  HOME_ACTION_DISC_CENTER,
  HomeActionBar,
  homeActionBarListInset,
} from "../components/HomeActionBar";
import { PokesNotice } from "../components/PokesNotice";
import { findThreadOwner, ScoreCommentsSheet } from "../components/ScoreCommentsSheet";
import { awaitingAcceptance, ScoreInvitation } from "../components/ScoreInvites";
import { ShareAnnouncementCard } from "../components/ShareAnnouncementCard";
import { StandingsCard, type StandingsRow } from "../components/StandingsCard";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { usePendingNudges } from "../hooks/usePendingNudges";
import { usePokeSender } from "../hooks/usePokeSender";
import { usePokesNotice } from "../hooks/usePokesNotice";
import { useReturnToPaste } from "../hooks/useReturnToPaste";
import { usePendingScores, useScoreWrite } from "../hooks/useScoreWrite";
import { formatGameDateLabel } from "../lib/gameDate";
import { addMoreGamesSize } from "../lib/gameDetail";
import { challengeShareScore, friendName, homePokeHandsShown, pokeRowStatus } from "../lib/nudges";
import { withPendingNudgesOnGames } from "../lib/pendingNudges";
import { pendingAdditions, scoreScope, withPendingScoresOnGames } from "../lib/pendingScores";
import { scoreLineLabel } from "../lib/scoreCheck";
import { homeLanding } from "../lib/scoreLanding";
import { isGameReteachable, specForGame, type TaughtScoreSpec } from "../lib/scoreSpecs";
import { summarizeGameScoreBody } from "../lib/scoresSummary";
import { isBeingAdded } from "../lib/trialGame";
import { useGameRecognizers } from "../lib/useGameRecognizers";
import { type ScorePostExtras, useTeachAvailable } from "../lib/useScoreCheck";
import { useGamesRuntime } from "../runtime";
import { useScoreLanding } from "../state/scoreLanding";
import { useSpoilers } from "../state/spoilers";
import { useTrialGame } from "../state/trialGame";
import { useViewDay } from "../state/viewDay";
import { GameScorePasteSheet } from "./GameScorePasteSheet";
import { AddMoreGamesCard, EmptyGamesHome } from "./games/AddMoreGamesCard";
import { GameCardList } from "./games/GameCardList";
import type { GameCardListHandle } from "./games/gameCardListProps";
import { HomeSidebarLinks } from "./games/HomeSidebarLinks";
import { LibraryBar } from "./games/LibraryBar";
import { TrialRow } from "./games/TrialRow";

function hasScore(entry: GameStandingsEntry): boolean {
  return entry.scoreRaw != null && entry.scoreRaw.length > 0;
}

export interface GamesHomeProps {
  headerLeft?: ReactNode;
}

export function GamesHome({ headerLeft = null }: GamesHomeProps) {
  const { wide } = useScreenLayout();
  const { token, user, routes } = useGamesRuntime();
  const router = useRouter();
  const { registerBottomInset } = useToast();
  const submitScore = useScoreWrite();
  const experiment = useExperiment();
  const pendingScores = usePendingScores();
  const livePoll = useLivePollingInterval();
  // The root SafeAreaView only pads the top edge; the action bar clears the
  // home indicator itself.
  const insets = useSafeAreaInsets();

  const { today: todayKey, viewDate, setViewDate } = useViewDay();
  const spoilers = useSpoilers(user?.id);
  const gamesKey = queryKeys.games.mine(todayKey);

  // The day picker re-dates every card's standings. The home play→paste loop
  // stays pinned to `todayKey`; only the displayed standings follow
  // `viewDate`. Posting to a past day lives on the per-game board. The
  // selection is shared with each game board (state/viewDay.tsx), so paging
  // days over there leaves home on the same day when you come back.
  const viewingToday = viewDate === todayKey;

  // Teach v2: "Fix score" on my own unread row, and the direction control in
  // the per-game board. Both are absent for an account without the capability.
  const teachAvailable = useTeachAvailable();
  const pokes = usePokeSender();
  const pokesNotice = usePokesNotice();
  const openProfile = useOpenProfile();
  const focused = useIsFocused();
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [thread, setThread] = useState<{ gameId: string; ownerId: string; day: string } | null>(
    null,
  );
  const [fixTarget, setFixTarget] = useState<FixScoreTarget | null>(null);

  const pendingNudges = usePendingNudges();
  const gamesQuery = useQuery({
    queryKey: gamesKey,
    queryFn: () => fetchMyGames(todayKey, token),
    enabled: !!token,
    refetchInterval: (query) =>
      focused && query.state.data?.games.some((g) => g.standings.entries.some(awaitingAcceptance))
        ? 6000
        : livePoll,
    // A poke still out shows as sent (`lib/pendingNudges.ts`).
    select: (list) =>
      withPendingScoresOnGames(withPendingNudgesOnGames(list, pendingNudges), pendingScores),
  });
  const myGames = gamesQuery.data?.games ?? [];
  const additions = pendingAdditions(myGames, viewDate, pendingScores);
  // Temporary boards participate in the regular card list, never library
  // ordering, recognizers or membership. Accepting replaces the card in place.
  const invitedGames = viewingToday
    ? gamesQuery.data?.invitedGames?.filter(
        (g) => !isBeingAdded(g.game, pendingScores) && !myGames.some((m) => m.gameId === g.gameId),
      )
    : undefined;
  const cards = invitedGames?.length ? [...myGames, ...invitedGames] : myGames;
  // Keep the date picker available to get back from a past day.
  const isEmpty =
    !gamesQuery.isPending &&
    !!gamesQuery.data &&
    myGames.length === 0 &&
    !gamesQuery.data.invitedGames?.length;
  const openAddGame = () => router.push(routes.addGame as Href);
  // Keeps this device's recognizers fresh, so the next share — often a cold
  // start straight into the share flow — is recognized with no request.
  const myGameIds = useMemo(
    () => (gamesQuery.data ? new Set(gamesQuery.data.games.map((g) => g.gameId)) : null),
    [gamesQuery.data],
  );
  useGameRecognizers(myGameIds);
  // A game played today without having it. Its card takes over once it is
  // posted, which adds it.
  const { trial, stop: stopTrial } = useTrialGame(user?.id, (id) => !!myGameIds?.has(id));
  const trialRow =
    trial &&
    !invitedGames?.some((g) => g.gameId === trial.id) &&
    !isBeingAdded(trial, pendingScores) ? (
      <TrialRow
        game={trial}
        onOpen={() => router.push(routes.game(trial.id, todayKey) as Href)}
        onStop={stopTrial}
      />
    ) : null;
  // The bar floats over the list, so the list pads its tail to clear it and
  // toasts lift above it while this screen is mounted.
  const barVisible = !gamesQuery.isPending && !isEmpty;
  const showSidebar = wide && barVisible && myGames.length > 0;
  const listInset = showSidebar ? insets.bottom : homeActionBarListInset(insets.bottom);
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
    select: (list) => withPendingScoresOnGames(list, pendingScores),
  });
  const viewStandings = useMemo(() => {
    const byGameId = new Map<string, HomeGame["standings"]>();
    for (const g of viewQuery.data?.games ?? []) byGameId.set(g.gameId, g.standings);
    for (const g of viewQuery.data?.invitedGames ?? []) byGameId.set(g.gameId, g.standings);
    return byGameId;
  }, [viewQuery.data]);

  const replyGame =
    thread?.day === viewDate ? cards.find((g) => g.gameId === thread.gameId)?.game : undefined;
  const replyEntry = replyGame
    ? findThreadOwner(viewStandings.get(replyGame.id)?.entries, thread?.ownerId)
    : undefined;

  // Coming back from (or making) a post: its game's card scrolls into view.
  const cardList = useRef<GameCardListHandle>(null);
  const { landing, arrive, end: endLanding, userScroll } = useScoreLanding();
  const landingStep = landing
    ? homeLanding(landing, {
        games: myGames,
        viewDate,
        pending: pendingScores,
        fetching: gamesQuery.isFetching,
      })
    : null;
  const landingGameId = landingStep?.gameId ?? null;
  const landingDone = !!landingStep?.done;
  // biome-ignore lint/correctness/useExhaustiveDependencies: new standings can move the card while it is held
  useEffect(() => {
    if (!landing) return;
    if (landingGameId) cardList.current?.scrollToGame(landingGameId, arrive(landing));
    if (landingDone) endLanding(landing);
  }, [landing, landingDone, landingGameId, gamesQuery.data, arrive, endLanding]);

  // Play-then-paste loop, scoped to the Games surface so a pending play
  // armed here never pops the Lists surface's sheet (and vice versa).
  const hasMyScore = useCallback(
    (gameId: string) =>
      myGames.find((g) => g.gameId === gameId)?.standings.viewerHasPlayed ?? false,
    [myGames],
  );
  const considerCopy =
    experiment.enabled &&
    viewingToday &&
    !!gamesQuery.data &&
    !thread &&
    !fixTarget &&
    !reportTarget;
  const { promptItemId, markPlaying, dismiss, checkPending } = useReturnToPaste({
    deferToSuggestion: considerCopy,
    hasScoreForItem: hasMyScore,
    scope: "games",
  });
  const pasteTarget: Game | null =
    (promptItemId ? cards.find((g) => g.gameId === promptItemId)?.game : null) ?? null;

  const post = ({
    game,
    ...draft
  }: {
    game: Pick<Game, "id" | "title">;
    scoreRaw: string;
    taught?: TaughtScoreSpec;
    inviteeIds?: string[];
    extras?: ScorePostExtras;
    note?: string;
    noteSpoiler?: boolean;
  }) => {
    if (
      submitScore({
        kind: "post",
        gameId: game.id,
        title: game.title,
        periodKey: todayKey,
        ...draft,
      })
    ) {
      setViewDate(todayKey);
      dismiss();
    }
  };

  // The library row's rule shows once the list has left its top.
  const [listScrolled, setListScrolled] = useState(false);
  const openManage = useCallback(
    (gameId?: string) => router.push(routes.manageLibrary(gameId) as Href),
    [router, routes],
  );
  const onHoldCard = useCallback(
    (mg: HomeGame) => {
      if (myGameIds?.has(mg.gameId)) openManage(mg.gameId);
      else router.push(routes.game(mg.gameId, viewDate) as Href);
    },
    [openManage, myGameIds, routes.game, router, viewDate],
  );

  const renderCard = useCallback(
    (mg: HomeGame, onLongPressBody: () => void) => {
      // Standings follow the rail's selected day; the game list itself (which
      // games, what order) stays the today-pinned canonical My Games.
      const standings = viewStandings.get(mg.gameId);
      const entries = (standings?.entries ?? []).filter(hasScore);
      // Poke hands once I've posted this game today; the allowance is only on
      // today's list, so a past day never shows them.
      const pokeAllowance = gamesQuery.data?.nudges;
      const posted = mg.standings.viewerHasPlayed;
      const hands = homePokeHandsShown({
        viewingToday,
        viewerPosted: posted,
        allowance: pokeAllowance,
      });
      const gate = spoilers(mg.game, posted);
      const rows: StandingsRow[] = entries.map((entry) => {
        // The box already shows a number, so the row only says it in words
        // when there is none ("Didn't finish").
        const outcome =
          entry.scoreValue === null ? scoreLineLabel(entry, mg.game, teachAvailable) : null;
        return {
          userId: entry.userId,
          displayName: entry.displayName,
          avatarUrl: entry.userId === user?.id ? user.avatarUrl : null,
          avatarVersion: entry.avatarVersion,
          viaTeammate: entry.viaTeammate,
          rank: entry.rank,
          playedWith: entry.playedWith,
          onReplies: (ownerId: string) => setThread({ gameId: mg.gameId, ownerId, day: viewDate }),
          invitation:
            viewingToday && !posted && entry.inviteId ? (
              <ScoreInvitation
                key={`${entry.inviteId}-${entry.scoreValue}`}
                inviteId={entry.inviteId}
                entry={entry}
                periodKey={todayKey}
                addsGame={!myGameIds?.has(mg.gameId)}
                onReport={() =>
                  setReportTarget({
                    userId: entry.userId,
                    name: entry.displayName,
                    kind: "score",
                    gameId: mg.gameId,
                    periodKey: todayKey,
                  })
                }
              />
            ) : null,
          pendingInvites: viewingToday ? entry.pendingInvites : undefined,
          body: summarizeGameScoreBody(mg.game, entry),
          scoreValue: entry.scoreValue,
          scoreUnit: mg.game.scoreUnit ?? null,
          ...(entry.adjusted ? { adjusted: true } : {}),
          ...(outcome ? { outcome } : {}),
          ...(entry.note
            ? {
                note: entry.note,
                noteSpoiler: entry.noteSpoiler,
                hiddenNote: entry.noteSpoiler ? gate : undefined,
              }
            : {}),
          commentCount: entry.commentCount,
          ...(hands && !entry.viaTeammate && !hasScoreCredit(entry, user?.id)
            ? {
                poke: {
                  status: pokeRowStatus(pokeAllowance, mg.nudgedUserIds, entry.userId),
                  challenged: mg.challengedUserIds?.includes(entry.userId) ?? false,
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
          onLongPressBody={onLongPressBody}
          onPlay={() => markPlaying({ id: mg.gameId, url: mg.game.url })}
          {...(posted
            ? {
                onPoke: () => {
                  const mine = mg.standings.entries.find((e) => hasScoreCredit(e, user?.id));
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
      pokes,
      gamesQuery.data?.nudges,
      myGameIds,
      todayKey,
      user?.id,
      user?.avatarUrl,
      teachAvailable,
      router,
      markPlaying,
      spoilers,
      viewStandings,
      viewDate,
      viewingToday,
      viewQuery.isPending,
      routes.game,
    ],
  );

  return (
    <Screen wide={showSidebar} style={styles.root} testID="games-home">
      <HomeHeader
        left={headerLeft}
        rightMinWidth={homeHeaderActionsMinWidth}
        right={<HomeHeaderActions inboxUnread={gamesQuery.data?.inboxUnread} />}
      />

      {/* The pokes notice shows alone: the other two wait until it is known
          not to apply, and for the rest of a visit in which it was closed. */}
      {pokesNotice.show ? <PokesNotice onDismiss={pokesNotice.dismiss} /> : null}
      {pokesNotice.holdOthers ? null : <AppUpdateBanner />}
      <ShareAnnouncementCard
        hasGames={gamesQuery.data ? myGames.length > 0 : undefined}
        held={pokesNotice.holdOthers}
      />

      <ScoreLayout
        sidebar={
          showSidebar ? (
            <>
              <Button
                label="Post a score"
                testID="games-post"
                onPress={() => router.push(routes.share as Href)}
                style={styles.post}
              />
              <DayPicker
                inline
                selectedDate={viewDate}
                today={todayKey}
                onSelectDate={setViewDate}
              />
              <HomeSidebarLinks onAddGames={openAddGame} onManageLibrary={() => openManage()} />
            </>
          ) : null
        }
      >
        <View style={styles.body}>
          {additions.map(({ write, entry, unit }) => (
            <StandingsCard
              key={scoreScope(write)}
              cardId={scoreScope(write)}
              title={write.title}
              coverGameId={write.gameId}
              coverGlyph="🎮"
              accent={tokens.accent.default}
              selfId={write.viewer.id}
              emptyFaces={[]}
              showCta={false}
              played
              onPlay={() => {}}
              rows={[
                {
                  ...entry,
                  scoreUnit: unit,
                  body: summarizeGameScoreBody({ title: write.title, url: null }, entry),
                  avatarUrl: user?.avatarUrl ?? null,
                },
              ]}
            />
          ))}
          {additions.length && !cards.length ? null : gamesQuery.isPending ? (
            <View style={styles.center}>
              <ActivityIndicator color={tokens.accent.default} />
            </View>
          ) : gamesQuery.isError && !gamesQuery.data ? (
            <View style={styles.center}>
              <EmptyState
                title="Couldn't load your games"
                description={errorMessage(gamesQuery.error)}
                action={
                  <Button label="Retry" variant="secondary" onPress={() => gamesQuery.refetch()} />
                }
              />
            </View>
          ) : isEmpty ? (
            <EmptyGamesHome
              onRefresh={() => gamesQuery.refetch()}
              trial={trialRow}
              onAddGame={openAddGame}
            />
          ) : (
            <>
              <LibraryBar
                showSidebar={showSidebar}
                scrolled={listScrolled}
                onManage={() => openManage()}
              />
              {/* Outside the list: a row put in above its cards while the home is
                  covered by the game's page would sit scrolled out of view. */}
              {trialRow}
              <GameCardList
                ref={cardList}
                userScroll={userScroll}
                games={cards}
                renderCard={renderCard}
                onHoldCard={onHoldCard}
                onScrolledChange={setListScrolled}
                onRefresh={() => gamesQuery.refetch()}
                bottomInset={listInset}
                footer={
                  <AddMoreGamesCard size={addMoreGamesSize(cards.length)} onPress={openAddGame} />
                }
              />
            </>
          )}
        </View>
      </ScoreLayout>
      {considerCopy && experiment.owner && !promptItemId ? (
        <ScoreSuggestion
          key={experiment.owner}
          owner={experiment.owner}
          today={todayKey}
          games={myGames}
          refresh={gamesQuery.refetch}
          bottom={listInset}
          fallback={checkPending}
        />
      ) : null}
      {/* The one write, always reachable, one-handed: post a score (adding
          games is that screen's "Add games"). Hidden on the empty
          home, whose card owns that action. */}
      {barVisible && !showSidebar ? (
        <HomeActionBar
          insetBottom={insets.bottom}
          onPress={() => router.push(routes.share as Href)}
        />
      ) : null}

      {/* Opposite corner from the "+", centred on its disc. */}
      <FeedbackButton lift={HOME_ACTION_DISC_CENTER - FEEDBACK_BUTTON_HEIGHT / 2} />

      <GameScorePasteSheet<Game>
        item={pasteTarget}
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
              onTeach: (game, scoreRaw, taught, details) =>
                post({ game, scoreRaw, taught, ...details }),
            }
          : {})}
        periodKey={todayKey}
        onSubmit={(game, scoreRaw, extras, details) =>
          post({
            game,
            scoreRaw,
            ...(extras ? { extras } : {}),
            ...details,
          })
        }
        onPostToOther={(other, scoreRaw, note) => {
          // The warning named a game; post there instead. A game outside My
          // Games is added by the post itself.
          post({
            game: other,
            scoreRaw,
            ...note,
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

      {user && token ? (
        <ScoreCommentsSheet
          key={JSON.stringify([user.id, viewDate])}
          viewerId={user.id}
          token={token}
          game={replyGame}
          gate={
            replyGame
              ? spoilers(replyGame, !!viewStandings.get(replyGame.id)?.viewerHasPlayed)
              : undefined
          }
          entry={replyEntry}
          periodKey={viewDate}
          day={formatGameDateLabel(viewDate, todayKey)}
          onClose={() => setThread(null)}
          onProfile={openProfile}
          onReport={setReportTarget}
        />
      ) : null}
      <ReportSheet target={reportTarget} token={token} onClose={() => setReportTarget(null)} />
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
  post: { marginBottom: tokens.space.xl },
  body: { flex: 1 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: tokens.space.lg,
  },
});
