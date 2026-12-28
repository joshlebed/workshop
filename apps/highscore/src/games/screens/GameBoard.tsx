import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import { INBOX_DAYS } from "@workshop/shared/constants";
import type {
  Game,
  GameLeaderboardResponse,
  GameStandingsEntry,
  GamesResponse,
} from "@workshop/shared/games";
import { formatScoreValue, hasScoreCredit, STREAK_MIN_DAYS } from "@workshop/shared/games";
import { confirm, formatRelative, openExternalUrl } from "@workshop/ui";
import { type Href, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { type Ref, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ViewInstance,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScoreSuggestion } from "../../clipboard/ScoreSuggestion";
import { useExperiment } from "../../clipboard/useExperiment";
import { FeedbackButton, feedbackButtonInset } from "../../feedback/FeedbackButton";
import { ReportSheet, type ReportTarget } from "../../moderation/ReportSheet";
import {
  Avatar,
  Button,
  EmptyState,
  PixelIcon,
  ScoreLayout,
  Screen,
  scoreType,
  shareTextType,
  Text,
  tokens,
  useScreenLayout,
  useToast,
} from "../../theme";
import { type GamePreview, gamePreviewKey } from "../api/gameDetail";
import { fetchGameLeaderboard, fetchMyGames } from "../api/games";
import { setScoreDirection } from "../api/teach";
import { DAY_PICKER_LENGTH, DayPicker } from "../components/DayPicker";
import { GameIcon } from "../components/GameIcon";
import { NoteBubble } from "../components/NoteBubble";
import { ReplyIndicator, replyActionLabel, showReplyIndicator } from "../components/ReplyIndicator";
import { useScoreActionsClearance } from "../components/ScoreActions";
import { findThreadOwner, ScoreCommentsSheet } from "../components/ScoreCommentsSheet";
import { ScoreComposer } from "../components/ScoreComposer";
import {
  awaitingAcceptance,
  CrossPostNames,
  PendingInvites,
  PostedScoreInvites,
  ScoreInvitation,
  SharedScoreActions,
} from "../components/ScoreInvites";
import { HiddenSpoiler } from "../components/Spoilers";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { usePendingNudges } from "../hooks/usePendingNudges";
import { usePokeSender } from "../hooks/usePokeSender";
import { useReturnToPaste } from "../hooks/useReturnToPaste";
import { usePendingScores, useScoreWrite } from "../hooks/useScoreWrite";
import { gameAboutLine } from "../lib/catalogSections";
import { formatGameDateLabel, resolveRailDate } from "../lib/gameDate";
import { gameDetailHeaderButtons } from "../lib/gameDetail";
import { goBack } from "../lib/navigation";
import {
  challengeShareScore,
  friendName,
  type PokeRowStatus,
  pokeAllowanceLabel,
  pokeHandLabel,
  pokeRowStatus,
} from "../lib/nudges";
import { withPendingNudgesOnBoard } from "../lib/pendingNudges";
import { withPendingScoresOnBoard, withPendingScoresOnGames } from "../lib/pendingScores";
import { scoreByline } from "../lib/scoreByline";
import { scoreLineLabel } from "../lib/scoreCheck";
import {
  composerScoreWrite,
  EMPTY_SCORE_DRAFT,
  failedScoreWrites,
  postToOtherScoreWrite,
  restoreScoreDraft,
  type ScoreDraft,
} from "../lib/scoreDraft";
import { specForGame } from "../lib/scoreSpecs";
import { summarizeGameScoreBody } from "../lib/scoresSummary";
import { isBeingAdded, playStartsTrial } from "../lib/trialGame";
import { type ScorePostExtras, useTeachAvailable } from "../lib/useScoreCheck";
import { useGamesRuntime } from "../runtime";
import { type SpoilerGate, useSpoilers } from "../state/spoilers";
import { useTrialGame } from "../state/trialGame";
import { useViewDay } from "../state/viewDay";
import { GameScorePasteSheet } from "./GameScorePasteSheet";
import {
  AddGameFooterButton,
  AlsoPlayLine,
  ChallengeBanner,
  PinnedChallengeScore,
} from "./gameDetail/parts";
import { useBoardLanding } from "./gameDetail/useBoardLanding";
import { useGameDetail, useGameDetailExtras } from "./gameDetail/useGameDetailExtras";

/**
 * Per-game board (G1b) — history for one game in My Games. The home card
 * owns today's standings; this screen is for paging back through past days
 * (header day picker) plus a paste slot for whichever day is showing.
 *
 * Rules:
 *   - Pasted scores upload to the bucket of the *selected* day, so a result
 *     finished just after midnight can still be posted to "Yesterday". Edit
 *     and Clear follow the same day.
 *   - Going past today on the day rail isn't offered.
 */
export default function GameBoard() {
  const { wide, available, fontScale } = useScreenLayout();
  const params = useLocalSearchParams<{
    id: string;
    date?: string;
    replies?: string;
    draft?: string;
    challenge?: string;
  }>();
  const gameId = Array.isArray(params.id) ? params.id[0] : params.id;
  const challengeToken = Array.isArray(params.challenge) ? params.challenge[0] : params.challenge;
  const { token, user, routes } = useGamesRuntime();
  const openProfile = useOpenProfile();
  const insets = useSafeAreaInsets();
  // The last row scrolls clear of the floating Feedback button.
  const feedbackInset = Math.max(feedbackButtonInset(insets.bottom), tokens.space.xxl * 2);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const router = useRouter();
  const submitScore = useScoreWrite();
  const experiment = useExperiment();
  const pendingScores = usePendingScores();

  const spoilers = useSpoilers(user?.id);
  const { today, viewDate: date, setViewDate } = useViewDay();
  const [replyTo, setReplyTo] = useState<{ ownerId: string; day: string } | null>(null);
  // A push can navigate to an already mounted board. Sync each new link once,
  // never on a day-picker change or midnight rollover. A score at the end of
  // the picker can age out while the reply is still in the inbox.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only sync incoming route params
  useEffect(() => {
    if (params.date == null) return;
    const length = DAY_PICKER_LENGTH + (params.replies ? INBOX_DAYS : 0);
    const day = resolveRailDate(params.date, today, length);
    setViewDate(day);
    setReplyTo(
      typeof params.replies === "string" && params.date === day
        ? { ownerId: params.replies, day }
        : null,
    );
  }, [params.date, params.replies, setViewDate]);
  // Edit (a 400) and Review (a 409) reopen the failed write by its opaque
  // mutation ID. Read once on mount: a later poll, response or route change
  // must never replace a draft the player is holding.
  const [composerDraft, setComposerDraft] = useState<ScoreDraft>(() =>
    restoreScoreDraft({
      draftId: params.draft,
      failed: failedScoreWrites(queryClient),
      viewerId: user?.id,
      gameId,
      periodKey: params.date,
      board: queryClient.getQueryData<GameLeaderboardResponse>(
        queryKeys.games.leaderboard(gameId ?? "", params.date ?? ""),
      ),
    }),
  );
  const { scoreRaw: draft, note: noteDraft, editing: editingScore } = composerDraft;
  // The editor was opened from my note, so the cursor starts there.
  const [noteFirst, setNoteFirst] = useState(false);
  // Teach v2: every read row states its score; the ranking footer.
  const teachAvailable = useTeachAvailable();
  // Row hands, the header's poke button and the challenge menu.
  const pokes = usePokeSender();

  // The game row (title / URL) comes from the My Games query when it is in
  // My Games (home cards put it in cache); any other game is read on its own
  // (`GET /v1/games/:id`, in `useGameDetailExtras`) and shows with an Add.
  const myGamesQuery = useQuery({
    queryKey: queryKeys.games.mine(today),
    queryFn: () => fetchMyGames(today, token),
    select: (list) => withPendingScoresOnGames(list, pendingScores),
    enabled: !!token,
  });
  const myGame = myGamesQuery.data?.games.find((g) => g.gameId === gameId);

  const detail = useGameDetail(gameId, token, myGamesQuery.isSuccess && !myGame);
  const game = myGame?.game ?? detail.data?.game;
  const pendingNudges = usePendingNudges();
  const focused = useIsFocused();
  const livePoll = useLivePollingInterval();
  const boardQuery = useQuery({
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
    select: (board) =>
      withPendingScoresOnBoard(withPendingNudgesOnBoard(board, pendingNudges), game, pendingScores),
  });

  // A game outside My Games, and the challenge a link opened.
  const extras = useGameDetailExtras({
    gameId,
    challengeToken,
    token,
    viewerId: user?.id ?? null,
    detail: detail.data,
    inMyGames: !!myGame,
    today,
    date,
    entries: boardQuery.data?.entries ?? [],
  });
  const inLibrary = extras.inLibrary;
  const { bottomOffset, onSpaceBelowCaret } = useScoreActionsClearance(
    !inLibrary,
    date === today && !editingScore,
  );
  const landing = useBoardLanding({
    gameId,
    gameUrl: game?.url,
    date,
    pending: pendingScores,
    fetching: boardQuery.isFetching,
    bottomInset: feedbackInset,
  });

  // Play on a game outside My Games: today's trial, and the paste sheet on the
  // way back, over this page (the home's sheet only knows My Games). A result
  // already in the page's own box needs no sheet.
  const postedToday =
    date === today &&
    !!boardQuery.data?.entries.some((e) => hasScoreCredit(e, user?.id) && !!e.scoreRaw?.length);
  const { start: startTrial } = useTrialGame(user?.id, (id) => inLibrary && id === gameId);
  const returning = useReturnToPaste({
    hasScoreForItem: () => postedToday || !!draft.trim(),
    scope: `trial:${gameId}`,
    // This game's page can also be open underneath (a friend's profile leads back to it).
    focused,
  });

  // Teach v2: whoever set a game's direction changes it outright; anyone
  // else's request waits for a second player asking for the same thing.
  const directionMutation = useMutation({
    mutationFn: ({ id, to }: { id: string; title: string; to: "asc" | "desc" }) =>
      setScoreDirection(id, to, token),
    onSuccess: async (data, { title }) => {
      if (data.applied) await queryClient.invalidateQueries({ queryKey: ["games"] });
      showToast({
        message: data.applied
          ? `${title} now ranks ${data.game.scoreDirection === "asc" ? "lower" : "higher"} scores first`
          : "The ranking changes when one more player agrees",
        tone: "success",
      });
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't change the ranking"), tone: "danger" });
    },
  });

  // Guideline 1.2: long-press a friend's score to report it.
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);

  if (!gameId) {
    return (
      <Screen style={styles.center}>
        <EmptyState title="Game not found" />
      </Screen>
    );
  }

  // Still loading the game itself (My Games on a cold start, or a game
  // outside it): draw the header at once from what the tapped row knew (the
  // inbox seeds `gamePreviewKey`), so the screen changes on the tap and the
  // board fills in after.
  const loadingPreview = gameId
    ? queryClient.getQueryData<GamePreview>(gamePreviewKey(gameId))
    : undefined;
  const loadingGame = myGamesQuery.isPending || (!game && detail.loading);
  if (loadingGame && loadingPreview) {
    return (
      <Screen testID="game-board-loading">
        <View style={styles.headerNav}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => goBack(routes.home)}
            testID="game-board-back"
            hitSlop={10}
            style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
          >
            <PixelIcon name="chevron-left" size={24} color={tokens.text.primary} />
          </Pressable>
          <GameIcon
            gameId={gameId}
            style={styles.titleBadge}
            fallback={
              <View style={[styles.titleBadge, styles.titleBadgePlaceholder]}>
                <Text style={styles.titleBadgeGlyph}>🎮</Text>
              </View>
            }
          />
          <View style={styles.titleText}>
            <Text variant="game" numberOfLines={1} style={styles.titleLabel}>
              {loadingPreview.title}
            </Text>
          </View>
        </View>
        <View style={styles.center}>
          <ActivityIndicator color={tokens.accent.default} />
        </View>
      </Screen>
    );
  }

  if (myGamesQuery.isPending) {
    return (
      <Screen style={styles.center}>
        <ActivityIndicator color={tokens.accent.default} />
      </Screen>
    );
  }

  if (myGamesQuery.isError && !myGamesQuery.data) {
    return (
      <Screen style={styles.center}>
        <EmptyState
          title="Couldn't load game"
          description={errorMessage(myGamesQuery.error)}
          action={
            <Button label="Retry" variant="secondary" onPress={() => myGamesQuery.refetch()} />
          }
        />
      </Screen>
    );
  }

  if (!game && detail.loading) {
    return (
      <Screen style={styles.center}>
        <ActivityIndicator color={tokens.accent.default} />
      </Screen>
    );
  }

  if (!game && detail.error) {
    return (
      <Screen style={styles.center}>
        <EmptyState
          title="Couldn't load game"
          description={errorMessage(detail.error)}
          action={<Button label="Retry" variant="secondary" onPress={detail.retry} />}
        />
      </Screen>
    );
  }

  if (!game) {
    return (
      <Screen style={styles.center}>
        <EmptyState
          title="Game not found"
          action={
            <Button label="Back to Games" variant="secondary" onPress={() => goBack(routes.home)} />
          }
        />
      </Screen>
    );
  }

  const isToday = date === today;
  const entries = boardQuery.data?.entries ?? [];
  const nudgeState = boardQuery.data?.nudges ?? null;
  const friendsOnBoard = entries.filter(
    (e) => !e.viaTeammate && !hasScoreCredit(e, user?.id),
  ).length;
  const nudgeLabel = pokeAllowanceLabel(nudgeState, friendsOnBoard);
  const thread = replyTo?.day === date ? findThreadOwner(entries, replyTo.ownerId) : undefined;
  const myEntry = entries.find((e) => hasScoreCredit(e, user?.id));
  const myScore = myEntry?.scoreRaw && myEntry.scoreRaw.length > 0 ? myEntry.scoreRaw : null;
  // The composer posts a first result OR edits an existing one — on any day
  // the picker can reach, not just today, so a puzzle finished right after
  // midnight still lands on the day it belongs to.
  const inviteOnScore =
    isToday && myEntry?.userId === user?.id && myEntry && gameId ? (
      <PostedScoreInvites entry={myEntry} gameId={gameId} periodKey={date} title={game.title} />
    ) : null;
  const composerMode: "new" | "edit" = myScore ? "edit" : "new";
  const gate = spoilers(game, !!myScore);
  const threadActions = {
    onThread: (ownerId: string) => setReplyTo({ ownerId, day: date }),
    reportAuthor: (person: Pick<GameStandingsEntry, "userId" | "displayName">) =>
      setReportTarget({
        kind: "score" as const,
        userId: person.userId,
        name: person.displayName,
        gameId,
        periodKey: date,
      }),
  };
  const dateLabel = formatGameDateLabel(date, today);
  const streak = myGame?.standings.viewerStreak ?? 0;
  const playedToday = myGame?.standings.viewerHasPlayed ?? false;
  const header = gameDetailHeaderButtons({ inLibrary, isToday });
  const beingAdded = isBeingAdded(game, pendingScores);
  const showAdd = !inLibrary && !beingAdded;
  const about = inLibrary ? null : gameAboutLine(game);
  const onPlay = () => {
    if (!playStartsTrial({ inLibrary, beingAdded, postedToday })) return;
    startTrial(game);
    returning.armReturn(game.id);
  };
  // React Native Web renders a real anchor when given href. Let the browser
  // handle Enter, modifier clicks and opening a single new tab.
  const playLink =
    Platform.OS === "web"
      ? {
          href: game.url,
          hrefAttrs: { target: "_blank", rel: "noopener noreferrer" },
          onPress: onPlay,
        }
      : {
          onPress: () => {
            onPlay();
            openExternalUrl(game.url);
          },
        };
  // The menu's link icon shares this: my score for the day, when I have one.
  const challengeTarget = {
    gameId: game.id,
    gameTitle: game.title,
    periodKey: date,
    score: challengeShareScore(
      myEntry ? summarizeGameScoreBody(game, myEntry) : null,
      myEntry?.scoreValue != null ? formatScoreValue(myEntry.scoreValue, game.scoreUnit) : null,
    ),
  };

  const onDate = (key: string) => {
    setViewDate(key);
    resetComposer();
  };

  function startEdit(entry: GameStandingsEntry, atNote = false) {
    setComposerDraft({
      scoreRaw: entry.scoreRaw ?? "",
      note: entry.note ?? "",
      noteSpoiler: entry.noteSpoiler,
      editing: true,
    });
    setNoteFirst(atNote);
  }

  function resetComposer() {
    setComposerDraft(EMPTY_SCORE_DRAFT);
  }
  const onSubmit = (extras?: ScorePostExtras, inviteeIds?: string[]) => {
    if (!user) return;
    const write = composerScoreWrite({
      draft: { ...composerDraft, inviteeIds },
      stored: myEntry,
      pending: pendingScores,
      viewerId: user.id,
      game,
      periodKey: date,
      ...(extras ? { extras } : {}),
    });
    const postAndAdd = !inLibrary && composerMode === "new";
    if (write && submitScore(write, postAndAdd ? "post-and-add" : undefined)) resetComposer();
  };

  const onPostToOther = (
    from: ScoreDraft,
    periodKey: string,
    other: { id: string; title: string },
  ) => {
    const write = postToOtherScoreWrite({ draft: from, fromGameId: game.id, other, periodKey });
    if (!write || !submitScore(write)) return false;
    resetComposer();
    router.replace(routes.game(other.id, periodKey) as Href);
    return true;
  };

  // The paste/edit slot: leads the board before I've posted, replaces my
  // row (at its rank) while editing.
  const composer = (
    <ScoreComposer
      title={game.title}
      onSpaceBelowCaret={onSpaceBelowCaret}
      mode={composerMode}
      shared={!!myEntry?.playedWith?.length}
      inviteOnScore={inviteOnScore}
      inLibrary={inLibrary}
      isToday={isToday}
      dateLabel={dateLabel}
      draft={draft}
      baseline={myScore ?? ""}
      onChangeDraft={(scoreRaw) => setComposerDraft((d) => ({ ...d, scoreRaw }))}
      note={noteDraft}
      noteSpoiler={composerDraft.noteSpoiler}
      baselineNoteSpoiler={myEntry?.noteSpoiler}
      onChangeNoteSpoiler={(noteSpoiler) => setComposerDraft((d) => ({ ...d, noteSpoiler }))}
      baselineNote={myEntry?.note ?? null}
      focusNote={noteFirst}
      onChangeNote={(note) => setComposerDraft((d) => ({ ...d, note }))}
      gameId={gameId ?? null}
      periodKey={date}
      today={today}
      onSubmit={onSubmit}
      onPostToOther={(other) => onPostToOther(composerDraft, date, other)}
      onCancel={resetComposer}
      onClear={async () => {
        const ok = await confirm({
          title: myEntry?.playedWith?.length
            ? "Clear the score for everyone?"
            : isToday
              ? "Clear your score for today?"
              : `Clear your score for ${dateLabel}?`,
          message: myEntry?.playedWith?.length
            ? "Everyone loses credit for this play. The score and all replies will be deleted."
            : myEntry?.commentCount
              ? "Your score and its replies will be removed. Other days are kept."
              : "Your result is removed. Scores on other days are kept.",
          confirmLabel: "Clear",
          destructive: true,
        });
        if (
          ok &&
          submitScore({ kind: "clear", gameId: game.id, title: game.title, periodKey: date })
        )
          resetComposer();
      }}
      userName={user?.displayName ?? null}
      userAvatarUrl={user?.avatarUrl ?? null}
    />
  );

  const gameIcon = (
    <GameIcon
      gameId={game.id}
      style={styles.titleBadge}
      fallback={
        <View style={[styles.titleBadge, styles.titleBadgePlaceholder]}>
          <Text style={styles.titleBadgeGlyph}>🎮</Text>
        </View>
      }
    />
  );
  const phonePicker = header.dayPicker && !wide;
  // At 375pt about 11 pixel glyphs fit beside the actions. Leave extra room
  // for an unbroken word or a name that could otherwise run to three lines.
  const longName = game.title.length > 18 || /\S{12}/u.test(game.title);
  const width = available / Math.max(1, fontScale);
  const split = phonePicker && (width < 375 || (header.poke && longName && width < 402));
  const title = (
    <Text
      testID="game-board-title"
      variant="game"
      style={[
        styles.titleLabel,
        !split && longName && header.poke && width < 430 && styles.tightTitle,
      ]}
    >
      {game.title}
    </Text>
  );
  const hasStreak = streak >= STREAK_MIN_DAYS;
  const streakBadge = hasStreak ? (
    <View
      style={styles.streak}
      accessibilityLabel={`${streak} day streak`}
      testID="game-board-streak"
    >
      <Text style={styles.streakFlame}>🔥</Text>
      <Text style={styles.streakCount}>{streak}</Text>
    </View>
  ) : null;
  const pickerLabel = [
    !split && game.title,
    `Showing ${dateLabel}`,
    hasStreak && `${streak} day streak`,
    "Change day",
  ]
    .filter(Boolean)
    .join(". ");
  const playColor = playedToday ? tokens.text.secondary : tokens.neon.pinkTint;
  const challengeColor = playedToday ? tokens.neon.pinkTint : tokens.text.secondary;

  return (
    <View style={styles.root}>
      <Screen wide={wide && header.dayPicker} testID="game-board">
        <View style={styles.headerNav}>
          <View style={[styles.gameHeading, split && styles.fullHeading]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={() => goBack(routes.home)}
              testID="game-board-back"
              hitSlop={{ left: 10, top: 10, bottom: 10 }}
              style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
            >
              <PixelIcon name="chevron-left" size={24} color={tokens.text.primary} />
            </Pressable>
            {header.manage ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Manage ${game.title} in your library`}
                onPress={() => router.push(routes.manageLibrary(gameId) as Href)}
                testID="game-board-manage"
                style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
              >
                {gameIcon}
              </Pressable>
            ) : (
              gameIcon
            )}
            {split ? title : null}
          </View>
          {phonePicker ? (
            <DayPicker
              selectedDate={date}
              today={today}
              onSelectDate={onDate}
              testID="game-board-day-picker"
              renderTrigger={(open, dayLabel) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={pickerLabel}
                  testID="game-board-day-picker"
                  onPress={open}
                  style={({ pressed }) => [
                    styles.boardPicker,
                    split && styles.splitPicker,
                    pressed && styles.navButtonPressed,
                  ]}
                >
                  {!split ? title : null}
                  <View style={styles.dayLine}>
                    {dayLabel}
                    {streakBadge}
                  </View>
                </Pressable>
              )}
            />
          ) : (
            <View style={styles.titleText}>
              {title}
              {streakBadge}
            </View>
          )}
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={playedToday ? `Play ${game.title} again` : `Play ${game.title}`}
              {...playLink}
              testID="game-board-title-link"
              style={({ pressed }) => [
                header.play === "outlined" ? styles.playButton : styles.action,
                pressed && styles.navButtonPressed,
              ]}
            >
              <PixelIcon name="play" size={24} color={playColor} />
              <Text
                variant={header.play === "outlined" ? "body" : "label"}
                style={{ color: playColor }}
              >
                Play
              </Text>
            </Pressable>
            {header.poke ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Challenge or poke friends in ${game.title}`}
                onPress={() => pokes.openMenu(challengeTarget)}
                testID="game-board-poke"
                style={({ pressed }) => [styles.action, pressed && styles.navButtonPressed]}
              >
                <PixelIcon name="poke" size={24} color={challengeColor} />
                <Text variant="label" style={{ color: challengeColor }}>
                  Challenge
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        {about ? (
          <Text
            variant="caption"
            tone="secondary"
            numberOfLines={1}
            style={styles.about}
            testID="game-board-about"
          >
            {about}
          </Text>
        ) : null}
        <ScoreLayout
          sidebar={
            wide && header.dayPicker ? (
              <DayPicker
                inline
                selectedDate={date}
                today={today}
                onSelectDate={onDate}
                testID="game-board-day-picker"
              />
            ) : null
          }
        >
          <KeyboardAwareScrollView
            // Keeps Save above the keyboard while the note is being typed.
            bottomOffset={bottomOffset}
            // Posting closes the keyboard and scrolls to my row: one of them moves it.
            disableScrollOnKeyboardHide
            ref={landing.scroll}
            {...landing.userScroll}
            onLayout={(e) => landing.onViewport(e.nativeEvent.layout.height)}
            testID="game-board-scroll"
            contentContainerStyle={[styles.body, { paddingBottom: feedbackInset }]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
          >
            {extras.banner || extras.pinned ? (
              <View style={styles.leaderboard}>
                {extras.banner ? <ChallengeBanner text={extras.banner} /> : null}
                {extras.pinned ? (
                  <PinnedChallengeScore
                    pinned={extras.pinned}
                    via={challengeToken}
                    requested={extras.pinnedRequested}
                    pending={extras.joinPending}
                    onAdd={extras.onJoin}
                  />
                ) : null}
              </View>
            ) : null}
            {boardQuery.isPending ? (
              <View style={styles.center}>
                <ActivityIndicator color={tokens.accent.default} />
              </View>
            ) : boardQuery.isError && !boardQuery.data ? (
              <View style={styles.scoresErrorBlock}>
                <Text tone="danger" style={styles.helper}>
                  Couldn't load scores.
                </Text>
                <View style={styles.scoresErrorAction}>
                  <Button
                    label="Try again"
                    variant="secondary"
                    size="md"
                    onPress={() => boardQuery.refetch()}
                    loading={boardQuery.isFetching}
                    testID="game-board-scores-retry"
                  />
                </View>
              </View>
            ) : (
              <View ref={landing.standings} style={styles.leaderboard}>
                {/* Before I've posted for this day, the paste composer leads.
                  Once posted, my row sits at its rank among everyone else's;
                  editing swaps the composer in at that same spot. */}
                {myScore ? null : composer}
                {entries.map((entry) => {
                  if (user && hasScoreCredit(entry, user.id)) {
                    const owner = entry.userId === user.id;
                    if (!myScore) return null;
                    if (owner && editingScore) return <View key={entry.userId}>{composer}</View>;
                    return (
                      <EntryRow
                        key={entry.userId}
                        {...threadActions}
                        rowRef={landing.myRow}
                        entry={entry}
                        game={game}
                        teachAvailable={teachAvailable}
                        isMe={owner}
                        sharedActions={
                          entry.playedWith?.length || inviteOnScore ? (
                            <View style={styles.playerActions}>
                              {inviteOnScore}
                              {!!entry.playedWith?.length && (
                                <SharedScoreActions
                                  entry={entry}
                                  gameId={gameId}
                                  periodKey={date}
                                />
                              )}
                            </View>
                          ) : undefined
                        }
                        myAvatarUrl={owner ? user.avatarUrl : undefined}
                        handSlot={!!nudgeState}
                        onPressPlayer={openProfile}
                        showPending={isToday}
                        onEdit={owner ? () => startEdit(entry) : undefined}
                        onEditNote={owner ? () => startEdit(entry, true) : undefined}
                      />
                    );
                  }
                  return (
                    <EntryRow
                      key={entry.userId}
                      {...threadActions}
                      entry={entry}
                      game={game}
                      teachAvailable={teachAvailable}
                      hiddenNote={entry.noteSpoiler ? gate : undefined}
                      isMe={false}
                      invitation={
                        isToday && !myScore && entry.inviteId ? (
                          <ScoreInvitation
                            key={`${entry.inviteId}-${entry.scoreValue}`}
                            inviteId={entry.inviteId}
                            entry={entry}
                            periodKey={today}
                            addsGame={!inLibrary}
                            onReport={() => threadActions.reportAuthor(entry)}
                          />
                        ) : null
                      }
                      onPressPlayer={openProfile}
                      nudge={
                        entry.viaTeammate
                          ? "hidden"
                          : pokeRowStatus(nudgeState, nudgeState?.nudgedUserIds, entry.userId)
                      }
                      nudgeChallenged={
                        nudgeState?.challengedUserIds?.includes(entry.userId) ?? false
                      }
                      onNudge={() =>
                        pokes.send(
                          {
                            gameId,
                            periodKey: date,
                            userId: entry.userId,
                            name: friendName(entry.displayName),
                          },
                          nudgeState,
                        )
                      }
                    />
                  );
                })}
                {extras.alsoPlay ? <AlsoPlayLine line={extras.alsoPlay} /> : null}
                {nudgeLabel ? (
                  <View style={styles.nudgeAllowance} testID="game-board-nudge-allowance">
                    <PixelIcon name="poke" size={16} color={tokens.text.muted} />
                    <Text variant="caption" tone="muted">
                      {nudgeLabel}
                    </Text>
                  </View>
                ) : null}
                {teachAvailable && inLibrary ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      directionMutation.mutate({
                        id: game.id,
                        title: game.title,
                        to: game.scoreDirection === "asc" ? "desc" : "asc",
                      })
                    }
                    disabled={directionMutation.isPending}
                    hitSlop={6}
                    style={styles.directionLink}
                    testID="game-board-direction"
                  >
                    <Text variant="caption" tone="muted">
                      {game.scoreDirection === "asc" ? "Lower is better" : "Higher is better"}
                      {" · "}
                      <Text variant="caption" tone="muted" style={styles.directionChange}>
                        Change
                      </Text>
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            )}
            {showAdd ? (
              <AddGameFooterButton
                hasDraft={!!draft.trim() || !!noteDraft.trim()}
                title={game.title}
                pending={extras.addPending}
                onPress={() => extras.onAdd(game.url)}
              />
            ) : null}
          </KeyboardAwareScrollView>
        </ScoreLayout>

        {experiment.enabled &&
        experiment.owner &&
        isToday &&
        myGame &&
        !myScore &&
        !draft &&
        !noteDraft &&
        !editingScore &&
        !thread &&
        !reportTarget &&
        !challengeToken ? (
          <ScoreSuggestion
            key={game.id}
            owner={experiment.owner}
            today={today}
            boardId={game.id}
            games={myGamesQuery.data?.games ?? []}
            refresh={myGamesQuery.refetch}
            bottom={feedbackInset}
          />
        ) : null}
        <FeedbackButton context={{ gameId: game.id, periodKey: date }} />

        <GameScorePasteSheet<Game>
          item={returning.promptItemId === game.id && !inLibrary ? game : null}
          spec={specForGame(game)}
          periodKey={today}
          addsGame
          onSubmit={(_, scoreRaw, sheetExtras, details) => {
            if (!user) return;
            const write = composerScoreWrite({
              draft: { ...EMPTY_SCORE_DRAFT, scoreRaw, ...details },
              stored: undefined,
              pending: pendingScores,
              viewerId: user.id,
              game,
              periodKey: today,
              ...(sheetExtras ? { extras: sheetExtras } : {}),
            });
            if (!write || !submitScore(write, "post-and-add")) return;
            returning.dismiss();
            setViewDate(today);
            resetComposer();
          }}
          onPostToOther={(other, scoreRaw, note) => {
            if (onPostToOther({ ...EMPTY_SCORE_DRAFT, scoreRaw, ...note }, today, other))
              returning.dismiss();
          }}
          onClose={returning.dismiss}
        />

        {user && token ? (
          <ScoreCommentsSheet
            key={JSON.stringify([user.id, game.id, date])}
            viewerId={user.id}
            token={token}
            game={game}
            periodKey={date}
            day={dateLabel}
            entry={thread}
            gate={gate}
            onClose={() => setReplyTo(null)}
            onReport={setReportTarget}
            onProfile={openProfile}
          />
        ) : null}
        <ReportSheet target={reportTarget} token={token} onClose={() => setReportTarget(null)} />
        {pokes.sheets}
      </Screen>
    </View>
  );
}

interface EntryRowProps {
  rowRef?: Ref<ViewInstance>;
  sharedActions?: React.ReactNode;
  onThread: (id: string) => void;
  reportAuthor: (person: Pick<GameStandingsEntry, "userId" | "displayName">) => void;
  entry: GameStandingsEntry;
  game: Pick<Game, "title" | "url" | "summarySpec" | "hasFormatter" | "scoreUnit">;
  /** Teach v2 is on for the viewer: every read row states its score. */
  teachAvailable: boolean;
  hiddenNote?: SpoilerGate;
  isMe: boolean;
  myAvatarUrl?: string | null;
  /** My row only: the pencil left of the score box opens the editor. */
  onEdit?: () => void;
  invitation?: React.ReactNode;
  showPending?: boolean;
  /** My row only: tapping my note opens the editor with the note focused. */
  onEditNote?: () => void;
  /** Tap the avatar or name → that player's profile. */
  onPressPlayer?: (userId: string) => void;
  /** A friend's row: whether (and how) the poke hand shows. */
  nudge?: PokeRowStatus;
  onNudge?: () => void;
  /** A lit hand was a challenge (sent before they posted), not a poke. */
  nudgeChallenged?: boolean;
  /** Other rows have hands, so a row without one (or a pencil) keeps the space. */
  handSlot?: boolean;
}

function EntryRow({
  rowRef,
  sharedActions,
  onThread,
  reportAuthor,
  entry,
  game,
  teachAvailable,
  hiddenNote,
  isMe,
  myAvatarUrl,
  onEdit,
  showPending,
  invitation,
  onEditNote,
  onPressPlayer,
  nudge = "hidden",
  onNudge,
  nudgeChallenged = false,
  handSlot = false,
}: EntryRowProps) {
  const players = scoreByline(entry);
  const primary = players[0];
  const name = primary.displayName ?? "Someone";
  // Same distillation as the home card (and the Lists clipboard recap): a
  // URL-only share formats to nothing → show "Played" rather than the link.
  const body = summarizeGameScoreBody(game, entry);
  // "adjusted": the player picked this score and the game's parser reads the
  // text differently. Tapping it shows the text as it was posted.
  const [showOriginal, setShowOriginal] = useState(false);
  const picked = scoreLineLabel(entry, game, teachAvailable);
  const scoreValue =
    entry.scoreValue != null && Number.isFinite(entry.scoreValue) ? entry.scoreValue : null;
  const openPlayer = onPressPlayer ? () => onPressPlayer(primary.userId) : undefined;
  const onReplies = entry.commentCount == null ? undefined : () => onThread(entry.userId);
  const onReport = isMe ? undefined : () => reportAuthor(entry);
  const count = entry.commentCount ?? 0;
  const replyLabel = replyActionLabel(name, isMe, count);
  const indicator =
    onReplies && showReplyIndicator(entry.commentCount, entry.note, isMe) ? (
      <View style={styles.indicator}>
        <ReplyIndicator count={count} testID={`game-board-replies-${entry.userId}`} />
      </View>
    ) : null;
  // The accessible action lives on the share text. The row remains a larger
  // tap target without swallowing profile, edit or poke controls on iOS.
  // The poke hand: a quiet pointing hand just left of the score box, the
  // small 16 glyph; the pencil on my own row matches, both in the same 28pt
  // box (44pt with the slop). It lights up once sent; with none left it still
  // takes a tap, which toasts that the day's allowance is used up.
  const hand =
    nudge !== "hidden" ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pokeHandLabel(name, nudge, nudgeChallenged)}
        aria-disabled={nudge === "sent"}
        onPress={onNudge}
        disabled={nudge === "sent"}
        testID={`game-board-nudge-${entry.userId}`}
        hitSlop={8}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          styles.editBtn,
          nudge !== "sent" && (pressed || hovered) && styles.editBtnHover,
        ]}
      >
        {/* Spent: dimmed so it no longer looks tappable (a tap still toasts). */}
        <View style={nudge === "spent" ? styles.handSpent : null}>
          <PixelIcon
            name="poke"
            size={16}
            color={nudge === "sent" ? tokens.neon.yellow : tokens.text.secondary}
          />
        </View>
      </Pressable>
    ) : null;
  return (
    <View ref={rowRef} style={styles.entry} testID={`game-board-row-${entry.userId}`}>
      <Pressable
        // On iOS an accessible Pressable is one element that swallows its
        // children, so VoiceOver could not reach the poke hand, the profile
        // or the edit button inside a row. Native opts the row out; its
        // long-press (report) still fires from a double-tap-and-hold on it.
        accessible={Platform.OS === "web" ? undefined : false}
        style={({ pressed }) => [
          styles.entryBox,
          (isMe || !!sharedActions) && styles.entryLineMe,
          pressed && onReplies && styles.pressedEntry,
        ]}
        onPress={onReplies}
        onLongPress={onReport}
        // Not `disabled` on my own row: on web that marks every control
        // inside (edit, the note) as disabled to assistive tech.
        focusable={false}
        accessibilityHint={onReport ? "Long-press to report this score" : undefined}
        testID={`game-board-score-row-${entry.userId}`}
      >
        <View style={styles.entryLine}>
          <View style={styles.entryMain}>
            {/* Rank · avatar · "Name · 3h ago" on one centred line… */}
            <View style={styles.entryHead}>
              <View style={styles.rankSlot}>
                <Text
                  style={
                    entry.rank == null
                      ? styles.rankDot
                      : [styles.rankText, entry.rank === 1 && styles.rankTextTop1]
                  }
                >
                  {entry.rank ?? "·"}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View ${name}'s profile`}
                onPress={openPlayer}
                disabled={!openPlayer}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.entryAvatar,
                  pressed && styles.entryIdentityPressed,
                ]}
                testID={`game-board-player-${primary.userId}`}
              >
                <Avatar
                  name={primary.displayName}
                  imageUrl={
                    myAvatarUrl ?? userAvatarImageUrl(primary.userId, primary.avatarVersion)
                  }
                  size="sm"
                />
              </Pressable>
              <View style={styles.entryHeadName}>
                {entry.playedWith ? (
                  <CrossPostNames players={players} />
                ) : (
                  <Pressable
                    onPress={openPlayer}
                    disabled={!openPlayer}
                    style={({ pressed }) => [
                      styles.entryNamePress,
                      pressed && styles.entryIdentityPressed,
                    ]}
                  >
                    <Text variant="label" style={styles.entryName} numberOfLines={1}>
                      {name}
                    </Text>
                  </Pressable>
                )}
                {entry.updatedAt ? (
                  <Text variant="caption" tone="muted" numberOfLines={1} style={styles.entryAgo}>
                    · {formatRelative(entry.updatedAt)}
                  </Text>
                ) : null}
              </View>
            </View>
            {/* …then the share text, indented under the name. */}
            <View style={styles.entryBody}>
              <Pressable
                accessible={!!onReplies}
                focusable={!!onReplies}
                accessibilityRole={onReplies ? "button" : undefined}
                accessibilityLabel={
                  onReplies
                    ? `${replyLabel}. ${scoreValue === null ? "Played" : formatScoreValue(scoreValue, game.scoreUnit)}`
                    : undefined
                }
                accessibilityHint={onReport ? "Long-press to report this score" : undefined}
                onPress={onReplies}
                onLongPress={onReport}
                style={({ pressed }) => (pressed && onReplies ? styles.entryIdentityPressed : null)}
              >
                <Text
                  style={[styles.scoreText, body ? null : styles.scoreTextMuted]}
                  testID={`game-board-score-${entry.userId}`}
                >
                  {body ?? "Played"}
                </Text>
              </Pressable>
              {/* A picked score is not necessarily legible in the text above, so
                say what counts — and flag it while the parser reads otherwise. */}
              {picked ? (
                <View style={styles.pickedRow}>
                  <Text variant="caption" tone="muted" testID={`game-board-picked-${entry.userId}`}>
                    {picked}
                  </Text>
                  {entry.adjusted ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Adjusted score. Show the original text"
                      onPress={() => setShowOriginal((shown) => !shown)}
                      hitSlop={8}
                      testID={`game-board-adjusted-${entry.userId}`}
                    >
                      <Text variant="caption" tone="muted" style={styles.adjustedLabel}>
                        adjusted
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
              {entry.adjusted && showOriginal ? (
                <Text
                  style={[styles.scoreText, styles.scoreTextMuted]}
                  testID={`game-board-original-${entry.userId}`}
                >
                  {entry.scoreRaw}
                </Text>
              ) : null}
            </View>
          </View>
          {onEdit ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit your score"
              onPress={onEdit}
              testID="game-board-edit-score"
              hitSlop={8}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                styles.editBtn,
                (pressed || hovered) && styles.editBtnHover,
              ]}
            >
              <PixelIcon name="pencil" size={16} color={tokens.text.secondary} />
            </Pressable>
          ) : null}
          {hand ?? (handSlot && !onEdit ? <View style={styles.editBtn} /> : null)}
          {scoreValue !== null ? (
            <View style={styles.scoreBox} testID={`game-board-value-${entry.userId}`}>
              <Text style={styles.scoreBoxText}>
                {formatScoreValue(scoreValue, game.scoreUnit)}
              </Text>
            </View>
          ) : null}
        </View>
        {/* Below the whole row, so the score box stays level with the share text. */}
        {/* The player's note: context, never part of the score. Mine opens
            the editor, where the note field is. */}
        {entry.note || indicator ? (
          <View style={styles.noteSlot}>
            {hiddenNote ? (
              <HiddenSpoiler gate={hiddenNote} />
            ) : entry.note ? (
              <View style={styles.bubble}>
                <NoteBubble
                  note={entry.note}
                  tagged={isMe && entry.noteSpoiler}
                  onPress={onEditNote}
                  accessibilityLabel={
                    onEditNote
                      ? `Your ${entry.noteSpoiler ? "spoiler " : ""}note: ${entry.note}`
                      : `Note: ${entry.note}`
                  }
                  testID={`game-board-note-${entry.userId}`}
                />
              </View>
            ) : null}
            {indicator}
          </View>
        ) : null}
      </Pressable>
      {sharedActions && <View style={styles.entryBody}>{sharedActions}</View>}
      {invitation && <View style={styles.entryBody}>{invitation}</View>}
      {showPending && entry.pendingInvites && (
        <View style={styles.entryBody}>
          <PendingInvites people={entry.pendingInvites} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  playerActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: tokens.space.lg,
  },
  root: { flex: 1, backgroundColor: tokens.bg.canvas, paddingTop: tokens.space.xl },
  adjustedLabel: { fontStyle: "italic", textDecorationLine: "underline" },
  pickedRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: tokens.space.sm,
    marginTop: tokens.space.xs,
  },
  gameHeading: { flexDirection: "row", alignItems: "center" },
  fullHeading: { width: "100%" },
  boardPicker: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "flex-start",
    gap: 2,
    borderRadius: tokens.radius.sm,
  },
  splitPicker: { marginLeft: tokens.space.md, minWidth: 128 },
  dayLine: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: tokens.space.xs,
    maxWidth: "100%",
  },
  actions: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs, marginLeft: "auto" },
  action: {
    minWidth: 44,
    minHeight: 48,
    paddingHorizontal: tokens.space.xs,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    borderRadius: tokens.radius.sm,
  },
  headerNav: {
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: tokens.space.xs,
    paddingRight: tokens.space.sm,
    rowGap: tokens.space.xs,
    paddingBottom: tokens.space.md,
  },
  // Under the title, on its left edge: past the header's inset, the back
  // button and the icon with its margin (`headerNav`, `navButton`, `titleBadge`).
  about: {
    marginTop: -tokens.space.sm,
    paddingLeft: tokens.space.xs + 44 + 32 + tokens.space.sm,
    paddingRight: tokens.space.md,
    paddingBottom: tokens.space.sm,
  },
  playButton: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.md,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.neon.pink,
  },
  navButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
  },
  navButtonPressed: { backgroundColor: tokens.bg.elevated },
  body: {
    paddingTop: tokens.space.md,
    paddingBottom: tokens.space.xxl * 2,
  },
  titleBadge: {
    marginRight: tokens.space.sm,
    width: 32,
    height: 32,
    borderRadius: tokens.radius.sm,
  },
  titleBadgePlaceholder: { alignItems: "center", justifyContent: "center" },
  // Emoji/glyph styles pin an explicit lineHeight ≥ fontSize — iOS clips a
  // glyph to the inherited line box otherwise (see app CLAUDE.md).
  titleBadgeGlyph: { fontSize: 18, lineHeight: 22 },
  titleText: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
  },
  titleLabel: { flexShrink: 1, maxWidth: "100%" },
  tightTitle: { fontSize: 11, lineHeight: 18 },
  streak: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  // Emoji/glyph styles pin an explicit lineHeight ≥ fontSize — iOS clips a
  // glyph to the inherited (22px body) line box otherwise (see app CLAUDE.md).
  streakFlame: { fontSize: 12, lineHeight: 16 },
  // Streak counts are score numerals (pixel face).
  streakCount: {
    ...scoreType(10),
    lineHeight: 16,
    color: tokens.text.secondary,
  },
  helper: {
    paddingVertical: tokens.space.lg,
    textAlign: "center",
    paddingHorizontal: tokens.space.xl,
  },
  scoresErrorBlock: {
    gap: tokens.space.sm,
    paddingBottom: tokens.space.md,
  },
  scoresErrorAction: { alignItems: "center" },
  leaderboard: {
    paddingHorizontal: tokens.space.xl,
  },
  // Teach v2 ranking direction — a quiet footer, not a header control.
  directionLink: { alignSelf: "center", marginTop: tokens.space.lg, padding: tokens.space.xs },
  directionChange: { textDecorationLine: "underline" },
  // Rows mirror the home card's standings: rank · avatar · name/time over the
  // share text · boxed parsed score. No rules between rows.
  entry: { gap: tokens.space.xs, paddingVertical: tokens.space.xs },
  entryBox: {
    paddingVertical: 4,
    paddingHorizontal: tokens.space.xs,
    marginHorizontal: -tokens.space.xs,
    borderRadius: tokens.radius.sm,
  },
  entryLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
  },
  // Under the share text: rank slot + gap, like `entryBody`.
  noteSlot: {
    paddingLeft: 20 + tokens.space.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
  },
  pressedEntry: { backgroundColor: tokens.bg.elevated },
  bubble: { flexShrink: 1, minWidth: 0 },
  indicator: { marginTop: tokens.space.sm },
  entryLineMe: { backgroundColor: tokens.accent.muted },
  entryAvatar: { borderRadius: tokens.radius.sm },
  entryIdentityPressed: { opacity: 0.6 },
  entryMain: { flex: 1, minWidth: 0, gap: tokens.space.sm },
  entryHead: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  entryHeadName: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
  },
  // Indent = rank slot + gap: the text starts flush with the avatar's left edge.
  entryBody: { minWidth: 0, gap: 2, paddingLeft: 20 + tokens.space.sm },
  entryNamePress: { flexShrink: 1, minWidth: 0 },
  entryName: { fontSize: tokens.font.size.sm, color: tokens.text.primary },
  entryAgo: { flexShrink: 0 },
  rankSlot: { width: 20, height: 20, alignItems: "center", justifyContent: "center" },
  rankText: { ...scoreType(10), color: tokens.text.muted },
  rankTextTop1: { color: tokens.neon.yellow },
  rankDot: { color: tokens.text.muted, fontSize: tokens.font.size.md },
  scoreBox: {
    flexShrink: 0,
    minWidth: 32,
    paddingHorizontal: tokens.space.sm,
    paddingVertical: 4,
    alignItems: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
  },
  scoreBoxText: { ...scoreType(10), lineHeight: 14, color: tokens.text.primary },
  editBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
  },
  editBtnHover: { backgroundColor: tokens.bg.elevated },
  handSpent: { opacity: 0.35 },
  nudgeAllowance: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: tokens.space.xs,
    marginTop: tokens.space.lg,
  },
  // Same share-text style as the home card's rows.
  scoreText: {
    color: tokens.text.secondary,
    ...shareTextType(tokens.font.size.xs),
  },
  scoreTextMuted: {
    color: tokens.text.muted,
    fontStyle: "italic",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: tokens.space.xl,
  },
});
