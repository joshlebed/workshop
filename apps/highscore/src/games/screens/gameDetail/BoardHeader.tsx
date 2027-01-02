// The game page's pinned header: back, the game, the day, Play and Challenge.

import type { Game } from "@workshop/shared/games";
import { STREAK_MIN_DAYS } from "@workshop/shared/games";
import { type Href, useRouter } from "expo-router";
import { type Insets, Pressable, type PressableProps, StyleSheet, View } from "react-native";
import { PixelIcon, scoreType, Text, tokens, useScreenLayout } from "../../../theme";
import { DayPicker } from "../../components/DayPicker";
import { GameIcon } from "../../components/GameIcon";
import { gameAboutLine } from "../../lib/catalogSections";
import { formatGameDateLabel } from "../../lib/gameDate";
import { boardHeaderLayout, type GameDetailHeaderButtons } from "../../lib/gameDetail";
import { goBack } from "../../lib/navigation";
import { useGamesRuntime } from "../../runtime";

export function BoardHeader({
  game,
  buttons,
  date,
  today,
  onDate,
  streak,
  playedToday,
  playLink,
  onChallenge,
}: {
  game: Game;
  buttons: GameDetailHeaderButtons;
  date: string;
  today: string;
  onDate: (day: string) => void;
  streak: number;
  /** Moves the highlight from Play to Challenge. */
  playedToday: boolean;
  /** Spread on Play: a real link on the web. */
  playLink: PressableProps;
  onChallenge: () => void;
}) {
  const router = useRouter();
  const { routes } = useGamesRuntime();
  const { wide, available, fontScale } = useScreenLayout();
  const { phonePicker, split, tight } = boardHeaderLayout({
    title: game.title,
    buttons,
    wide,
    available,
    fontScale,
  });
  const title = (
    <Text
      testID="game-board-title"
      variant="game"
      style={[styles.titleLabel, tight && styles.tightTitle]}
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
    `Showing ${formatGameDateLabel(date, today)}`,
    hasStreak && `${streak} day streak`,
    "Change day",
  ]
    .filter(Boolean)
    .join(". ");
  const playColor = playedToday ? tokens.text.secondary : tokens.neon.pinkTint;
  const challengeColor = playedToday ? tokens.neon.pinkTint : tokens.text.secondary;
  // Only a game outside My Games says what it is.
  const about = buttons.manage ? null : gameAboutLine(game);

  return (
    <>
      <View style={styles.headerNav}>
        <View style={[styles.gameHeading, split && styles.fullHeading]}>
          <BackButton hitSlop={{ left: 10, top: 10, bottom: 10 }} />
          {buttons.manage ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Manage ${game.title} in your library`}
              onPress={() => router.push(routes.manageLibrary(game.id) as Href)}
              testID="game-board-manage"
              style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
            >
              <HeaderIcon gameId={game.id} />
            </Pressable>
          ) : (
            <HeaderIcon gameId={game.id} />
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
              buttons.play === "outlined" ? styles.playButton : styles.action,
              pressed && styles.navButtonPressed,
            ]}
          >
            <PixelIcon name="play" size={24} color={playColor} />
            <Text
              variant={buttons.play === "outlined" ? "body" : "label"}
              style={{ color: playColor }}
            >
              Play
            </Text>
          </Pressable>
          {buttons.poke ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Challenge or poke friends in ${game.title}`}
              onPress={onChallenge}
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
    </>
  );
}

/** The header while the game loads, from what the tapped row knew. */
export function BoardHeaderPreview({ gameId, title }: { gameId: string; title: string }) {
  return (
    <View style={styles.headerNav}>
      <BackButton hitSlop={10} />
      <HeaderIcon gameId={gameId} />
      <View style={styles.titleText}>
        <Text variant="game" numberOfLines={1} style={styles.titleLabel}>
          {title}
        </Text>
      </View>
    </View>
  );
}

function BackButton({ hitSlop }: { hitSlop: number | Insets }) {
  const { routes } = useGamesRuntime();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      onPress={() => goBack(routes.home)}
      testID="game-board-back"
      hitSlop={hitSlop}
      style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
    >
      <PixelIcon name="chevron-left" size={24} color={tokens.text.primary} />
    </Pressable>
  );
}

function HeaderIcon({ gameId }: { gameId: string }) {
  return (
    <GameIcon
      gameId={gameId}
      style={styles.titleBadge}
      fallback={
        <View style={[styles.titleBadge, styles.titleBadgePlaceholder]}>
          <Text style={styles.titleBadgeGlyph}>🎮</Text>
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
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
});
