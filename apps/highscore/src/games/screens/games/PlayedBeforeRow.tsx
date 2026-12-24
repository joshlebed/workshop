// Manage library's last line about games the player has scores for and no
// longer has: a quiet row that opens Find games on them. Nothing at zero.

import { Pressable, StyleSheet } from "react-native";
import { bodyType, PixelIcon, Text, tokens } from "../../../theme";
import { pastGamesLine } from "../../lib/playedBefore";

export function PlayedBeforeRow({ count, onPress }: { count: number; onPress: () => void }) {
  if (count === 0) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${pastGamesLine(count)}. Find games`}
      onPress={onPress}
      testID="manage-library-played-before"
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        (pressed || hovered) && styles.rowHover,
      ]}
    >
      <PixelIcon name="clock" size={16} color={tokens.text.secondary} />
      <Text variant="label" tone="secondary" style={styles.text}>
        {pastGamesLine(count)}
      </Text>
      <Text style={styles.link}>Find games</Text>
      <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    alignSelf: "stretch",
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    marginTop: tokens.space.sm,
    // The press fill bleeds a little past the text column.
    marginHorizontal: -tokens.space.sm,
    paddingHorizontal: tokens.space.sm,
    borderRadius: tokens.radius.sm,
  },
  rowHover: { backgroundColor: tokens.bg.surface },
  text: { flex: 1, minWidth: 0 },
  link: { ...bodyType("semibold"), fontSize: 14, lineHeight: 18, color: tokens.neon.pinkTint },
});
