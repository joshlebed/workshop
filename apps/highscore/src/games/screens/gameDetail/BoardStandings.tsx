// The day's scores on the game page: the paste box, every row, and the quiet
// lines under them. How one row looks is `BoardRow`.

import type { UseQueryResult } from "@tanstack/react-query";
import type { Game, GameLeaderboardResponse, GameStandingsEntry } from "@workshop/shared/games";
import { hasScoreCredit } from "@workshop/shared/games";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import type { ReportTarget } from "../../../moderation/ReportSheet";
import { Button, PixelIcon, Text, tokens } from "../../../theme";
import { ScoreInvitation, SharedScoreActions } from "../../components/ScoreInvites";
import { useOpenProfile } from "../../hooks/useOpenProfile";
import type { PokeSender } from "../../hooks/usePokeSender";
import { friendsOnBoard, viewerScore } from "../../lib/boardEntries";
import type { AlsoPlay } from "../../lib/gameDetail";
import { friendName, pokeAllowanceLabel, pokeRowStatus } from "../../lib/nudges";
import { useTeachAvailable } from "../../lib/useScoreCheck";
import { useGamesRuntime } from "../../runtime";
import type { SpoilerGate } from "../../state/spoilers";
import { BoardRow } from "./BoardRow";
import { AlsoPlayLine } from "./parts";
import type { useBoardLanding } from "./useBoardLanding";
import type { useRankingDirection } from "./useRankingDirection";

interface BoardStandingsProps {
  board: UseQueryResult<GameLeaderboardResponse>;
  game: Game;
  inLibrary: boolean;
  date: string;
  today: string;
  /** The paste box. It leads until I post, then takes my row's place while I edit. */
  composer: ReactNode;
  editing: boolean;
  onEdit: (entry: GameStandingsEntry, atNote?: boolean) => void;
  /** "Played together?" for my own score today. */
  inviteOnScore: ReactNode;
  /** Hides friends' spoiler notes until I have a score or ask to see them. */
  gate: SpoilerGate | undefined;
  landing: ReturnType<typeof useBoardLanding>;
  pokes: PokeSender;
  onThread: (ownerId: string) => void;
  onReport: (target: ReportTarget) => void;
  alsoPlay: AlsoPlay | null;
  direction: ReturnType<typeof useRankingDirection>;
}

export function BoardStandings({
  board,
  game,
  inLibrary,
  date,
  today,
  composer,
  editing,
  onEdit,
  inviteOnScore,
  gate,
  landing,
  pokes,
  onThread,
  onReport,
  alsoPlay,
  direction,
}: BoardStandingsProps) {
  const { user } = useGamesRuntime();
  const openProfile = useOpenProfile();
  // Teach v2: every read row states its score; the ranking footer.
  const teachAvailable = useTeachAvailable();

  if (board.isPending) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={tokens.accent.default} />
      </View>
    );
  }
  if (board.isError && !board.data) {
    return (
      <View style={styles.scoresErrorBlock}>
        <Text tone="danger" style={styles.helper}>
          Couldn't load scores.
        </Text>
        <View style={styles.scoresErrorAction}>
          <Button
            label="Try again"
            variant="secondary"
            size="md"
            onPress={() => board.refetch()}
            loading={board.isFetching}
            testID="game-board-scores-retry"
          />
        </View>
      </View>
    );
  }

  const isToday = date === today;
  const entries = board.data?.entries ?? [];
  const nudges = board.data?.nudges ?? null;
  const { myScore } = viewerScore(entries, user?.id);
  const nudgeLabel = pokeAllowanceLabel(nudges, friendsOnBoard(entries, user?.id).length);
  // Guideline 1.2: long-press a friend's score to report it.
  const reportAuthor = (person: Pick<GameStandingsEntry, "userId" | "displayName">) =>
    onReport({
      kind: "score",
      userId: person.userId,
      name: person.displayName,
      gameId: game.id,
      periodKey: date,
    });
  const rowProps = { game, teachAvailable, onThread, reportAuthor, onPressPlayer: openProfile };

  return (
    <View ref={landing.standings} style={styles.leaderboard}>
      {/* Before I've posted for this day, the paste composer leads.
        Once posted, my row sits at its rank among everyone else's;
        editing swaps the composer in at that same spot. */}
      {myScore ? null : composer}
      {entries.map((entry) => {
        if (user && hasScoreCredit(entry, user.id)) {
          const owner = entry.userId === user.id;
          if (!myScore) return null;
          if (owner && editing) return <View key={entry.userId}>{composer}</View>;
          return (
            <BoardRow
              key={entry.userId}
              {...rowProps}
              rowRef={landing.myRow}
              entry={entry}
              isMe={owner}
              sharedActions={
                entry.playedWith?.length || inviteOnScore ? (
                  <View style={styles.playerActions}>
                    {inviteOnScore}
                    {!!entry.playedWith?.length && (
                      <SharedScoreActions entry={entry} gameId={game.id} periodKey={date} />
                    )}
                  </View>
                ) : undefined
              }
              myAvatarUrl={owner ? user.avatarUrl : undefined}
              handSlot={!!nudges}
              showPending={isToday}
              onEdit={owner ? () => onEdit(entry) : undefined}
              onEditNote={owner ? () => onEdit(entry, true) : undefined}
            />
          );
        }
        return (
          <BoardRow
            key={entry.userId}
            {...rowProps}
            entry={entry}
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
                  onReport={() => reportAuthor(entry)}
                />
              ) : null
            }
            nudge={
              entry.viaTeammate
                ? "hidden"
                : pokeRowStatus(nudges, nudges?.nudgedUserIds, entry.userId)
            }
            nudgeChallenged={nudges?.challengedUserIds?.includes(entry.userId) ?? false}
            onNudge={() =>
              pokes.send(
                {
                  gameId: game.id,
                  periodKey: date,
                  userId: entry.userId,
                  name: friendName(entry.displayName),
                },
                nudges,
              )
            }
          />
        );
      })}
      {alsoPlay ? <AlsoPlayLine line={alsoPlay} /> : null}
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
          onPress={() => direction.flip(game)}
          disabled={direction.pending}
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
  );
}

const styles = StyleSheet.create({
  playerActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: tokens.space.lg,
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
  nudgeAllowance: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: tokens.space.xs,
    marginTop: tokens.space.lg,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: tokens.space.xl,
  },
});
