// "Trying today" above the Games home's cards: the game someone tapped Play on
// without having it in My Games (`lib/trialGame.ts`). The name and Post both
// open its page, where the paste box leads and posting adds it.

import { Pressable, StyleSheet, View } from "react-native";
import { bodyType, homeLayout, IconButton, PixelIcon, Text, tokens } from "../../../theme";
import { GameIcon } from "../../components/GameIcon";
import type { TrialGame } from "../../lib/trialGame";

export function TrialRow({
  game,
  onOpen,
  onStop,
}: {
  game: TrialGame;
  onOpen: () => void;
  onStop: () => void;
}) {
  return (
    <View style={styles.row} testID="games-trial">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Trying today: ${game.title}`}
        onPress={onOpen}
        style={({ pressed, hovered }) => [styles.game, (pressed || hovered) && styles.pressed]}
        testID="games-trial-open"
      >
        <GameIcon
          gameId={game.id}
          style={styles.icon}
          fallback={
            <View style={styles.icon}>
              <Text style={styles.glyph}>🎮</Text>
            </View>
          }
        />
        <View style={styles.text}>
          <Text variant="overline" style={styles.overline}>
            Trying today
          </Text>
          <Text variant="game" numberOfLines={1}>
            {game.title}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Post your ${game.title} score`}
        onPress={onOpen}
        style={({ pressed, hovered }) => [styles.post, (pressed || hovered) && styles.postPressed]}
        testID="games-trial-post"
      >
        <Text style={styles.postLabel}>Post</Text>
      </Pressable>
      <IconButton
        accessibilityLabel={`Stop showing ${game.title}`}
        onPress={onStop}
        testID="games-trial-stop"
        style={styles.stop}
      >
        <PixelIcon name="close" size={16} color={tokens.text.secondary} />
      </IconButton>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: tokens.space.xs,
    marginBottom: tokens.space.sm,
    marginHorizontal: homeLayout.horizontalInset,
    paddingVertical: tokens.space.xs,
    paddingLeft: tokens.space.md,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.md,
    backgroundColor: tokens.bg.surface,
  },
  game: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingRight: tokens.space.sm,
  },
  pressed: { opacity: 0.7 },
  icon: {
    width: 32,
    height: 32,
    borderRadius: tokens.radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  // Emoji pin an explicit lineHeight ≥ fontSize, or iOS clips them.
  glyph: { fontSize: 18, lineHeight: 22 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  // Yellow marks "today", never something to tap (DESIGN.md → Palette).
  overline: { color: tokens.neon.yellow },
  post: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: tokens.space.md,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.neon.pink,
    backgroundColor: tokens.accent.muted,
  },
  postPressed: { backgroundColor: `${tokens.accent.default}33` },
  postLabel: { ...bodyType("semibold"), fontSize: 15, lineHeight: 20, color: tokens.neon.pinkTint },
  stop: { width: 44, height: 44 },
});
