import type { Game } from "@workshop/shared/games";
import { formatScoreValue } from "@workshop/shared/games";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScoreSuggestion } from "../../clipboard/ScoreSuggestion";
import { useExperiment } from "../../clipboard/useExperiment";
import { FeedbackButton, feedbackButtonInset } from "../../feedback/FeedbackButton";
import { ReportSheet, type ReportTarget } from "../../moderation/ReportSheet";
import { ScoreLayout, Screen, tokens, useScreenLayout } from "../../theme";
import { DayPicker } from "../components/DayPicker";
import { useScoreActionsClearance } from "../components/ScoreActions";
import { findThreadOwner, ScoreCommentsSheet } from "../components/ScoreCommentsSheet";
import { ScoreComposer } from "../components/ScoreComposer";
import { PostedScoreInvites } from "../components/ScoreInvites";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { usePokeSender } from "../hooks/usePokeSender";
import { viewerScore } from "../lib/boardEntries";
import { formatGameDateLabel } from "../lib/gameDate";
import { gameDetailHeaderButtons } from "../lib/gameDetail";
import { challengeShareScore } from "../lib/nudges";
import { specForGame } from "../lib/scoreSpecs";
import { summarizeGameScoreBody } from "../lib/scoresSummary";
import { useGamesRuntime } from "../runtime";
import { useSpoilers } from "../state/spoilers";
import { GameScorePasteSheet } from "./GameScorePasteSheet";
import { BoardHeader } from "./gameDetail/BoardHeader";
import { BoardPlaceholder } from "./gameDetail/BoardPlaceholder";
import { BoardStandings } from "./gameDetail/BoardStandings";
import { AddGameFooterButton, OpenedChallenge } from "./gameDetail/parts";
import { useBoardComposer } from "./gameDetail/useBoardComposer";
import { useBoardData } from "./gameDetail/useBoardData";
import { useBoardLanding } from "./gameDetail/useBoardLanding";
import { useBoardPlay } from "./gameDetail/useBoardPlay";
import { useBoardRoute } from "./gameDetail/useBoardRoute";
import { useGameDetailExtras } from "./gameDetail/useGameDetailExtras";
import { useRankingDirection } from "./gameDetail/useRankingDirection";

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
 *
 * This file places the parts; each lives in `gameDetail/`. State that must
 * outlast a reload of the board (the draft, above all) is held here, above the
 * loading states, never in a part that a reload unmounts.
 */
export default function GameBoard() {
  const { token, user } = useGamesRuntime();
  const { wide } = useScreenLayout();
  const insets = useSafeAreaInsets();
  // The last row scrolls clear of the floating Feedback button.
  const feedbackInset = Math.max(feedbackButtonInset(insets.bottom), tokens.space.xxl * 2);
  const openProfile = useOpenProfile();
  const experiment = useExperiment();
  const spoilers = useSpoilers(user?.id);
  // Row hands, the header's poke button and the challenge menu.
  const pokes = usePokeSender();

  const route = useBoardRoute();
  const { gameId, challengeToken, today, date, setViewDate } = route;
  const isToday = date === today;
  const data = useBoardData({ gameId, today, date });
  const { game, myGame, board, entries, pendingScores: pending } = data;
  const { myEntry, myScore } = viewerScore(entries, user?.id);
  // A game outside My Games, and the challenge a link opened.
  const extras = useGameDetailExtras({
    gameId,
    challengeToken,
    token,
    viewerId: user?.id ?? null,
    detail: data.detail.data,
    inMyGames: !!myGame,
    today,
    date,
    entries,
  });
  const { inLibrary } = extras;
  const composer = useBoardComposer({
    gameId,
    game,
    draftId: route.draftId,
    linkedDay: route.linkedDay,
    today,
    date,
    myEntry,
    myScore,
    inLibrary,
    pending,
  });
  const { draft } = composer;
  const play = useBoardPlay({
    gameId,
    game,
    inLibrary,
    postedToday: isToday && !!myScore,
    hasDraft: !!draft.scoreRaw.trim(),
    pending,
  });
  const direction = useRankingDirection();
  const { bottomOffset, onSpaceBelowCaret } = useScoreActionsClearance(
    !inLibrary,
    isToday && !draft.editing,
  );
  const landing = useBoardLanding({
    gameId,
    gameUrl: game?.url,
    date,
    pending,
    fetching: board.isFetching,
    bottomInset: feedbackInset,
  });
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);

  if (!gameId || !game || data.phase !== "ready") {
    return <BoardPlaceholder gameId={gameId} data={data} />;
  }

  const buttons = gameDetailHeaderButtons({ inLibrary, isToday });
  const dateLabel = formatGameDateLabel(date, today);
  const gate = spoilers(game, !!myScore);
  const thread = route.threadOwnerId ? findThreadOwner(entries, route.threadOwnerId) : undefined;
  const onDate = (day: string) => {
    setViewDate(day);
    composer.reset();
  };
  // Only today, and only on a score of my own.
  const inviteOnScore =
    isToday && myEntry && myEntry.userId === user?.id ? (
      <PostedScoreInvites entry={myEntry} gameId={gameId} periodKey={date} title={game.title} />
    ) : null;

  return (
    <View style={styles.root}>
      <Screen wide={wide && buttons.dayPicker} testID="game-board">
        <BoardHeader
          game={game}
          buttons={buttons}
          date={date}
          today={today}
          onDate={onDate}
          streak={myGame?.standings.viewerStreak ?? 0}
          playedToday={myGame?.standings.viewerHasPlayed ?? false}
          playLink={play.link(game.url)}
          onChallenge={() =>
            pokes.openMenu({
              gameId: game.id,
              gameTitle: game.title,
              periodKey: date,
              // The menu's link icon shares this: my score for the day, when I have one.
              score: challengeShareScore(
                myEntry ? summarizeGameScoreBody(game, myEntry) : null,
                myEntry?.scoreValue != null
                  ? formatScoreValue(myEntry.scoreValue, game.scoreUnit)
                  : null,
              ),
            })
          }
        />
        <ScoreLayout
          sidebar={
            wide && buttons.dayPicker ? (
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
            <OpenedChallenge extras={extras} via={challengeToken} />
            <BoardStandings
              board={board}
              game={game}
              inLibrary={inLibrary}
              date={date}
              today={today}
              composer={
                <ScoreComposer
                  {...composer.box}
                  gameId={gameId}
                  title={game.title}
                  inviteOnScore={inviteOnScore}
                  onSpaceBelowCaret={onSpaceBelowCaret}
                  userName={user?.displayName ?? null}
                  userAvatarUrl={user?.avatarUrl ?? null}
                />
              }
              editing={draft.editing}
              onEdit={composer.startEdit}
              inviteOnScore={inviteOnScore}
              gate={gate}
              landing={landing}
              pokes={pokes}
              onThread={route.openThread}
              onReport={setReportTarget}
              alsoPlay={extras.alsoPlay}
              direction={direction}
            />
            {!inLibrary && !play.beingAdded ? (
              <AddGameFooterButton
                hasDraft={!!draft.scoreRaw.trim() || !!draft.note.trim()}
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
        !draft.scoreRaw &&
        !draft.note &&
        !draft.editing &&
        !thread &&
        !reportTarget &&
        !challengeToken ? (
          <ScoreSuggestion
            key={game.id}
            owner={experiment.owner}
            today={today}
            boardId={game.id}
            games={data.myGames.data?.games ?? []}
            refresh={data.myGames.refetch}
            bottom={feedbackInset}
          />
        ) : null}
        <FeedbackButton context={{ gameId: game.id, periodKey: date }} />

        <GameScorePasteSheet<Game>
          item={play.returnedFrom}
          spec={specForGame(game)}
          periodKey={today}
          addsGame
          onSubmit={(_, scoreRaw, sheetExtras, details) => {
            if (!composer.submitReturned({ scoreRaw, ...details }, sheetExtras)) return;
            play.dismissReturn();
            setViewDate(today);
          }}
          onPostToOther={(other, scoreRaw, details) => {
            if (composer.submitReturnedToOther({ scoreRaw, ...details }, other))
              play.dismissReturn();
          }}
          onClose={play.dismissReturn}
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
            onClose={route.closeThread}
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

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: tokens.bg.canvas, paddingTop: tokens.space.xl },
  body: {
    paddingTop: tokens.space.md,
    paddingBottom: tokens.space.xxl * 2,
  },
});
