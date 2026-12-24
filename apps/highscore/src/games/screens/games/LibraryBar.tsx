// The Games home's library row: "MY GAMES 12" and the way into Manage library.
// It sits above the list, outside its scroll, so it stays in view; a rule
// appears under it once the list has moved.

import { Pressable, StyleSheet, View } from "react-native";
import { bodyType, homeLayout, Text, tokens } from "../../../theme";

const LIBRARY_BAR_HEIGHT = 44;

export function LibraryBar({
  count,
  scrolled,
  onManage,
}: {
  count: number;
  scrolled: boolean;
  onManage: () => void;
}) {
  return (
    <View style={[styles.bar, scrolled && styles.barScrolled]} testID="games-library-bar">
      <View style={styles.label}>
        <Text variant="overline" tone="secondary" accessibilityRole="header">
          My games
        </Text>
        <Text variant="overline" tone="muted" testID="games-library-count">
          {count}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={onManage}
        hitSlop={{ left: 12, right: 12 }}
        style={({ pressed, hovered }) => [styles.manage, (pressed || hovered) && styles.pressed]}
        testID="games-manage-library"
      >
        <Text style={styles.manageLabel}>Manage library</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: LIBRARY_BAR_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: homeLayout.horizontalInset,
    borderBottomWidth: 1,
    borderBottomColor: "transparent",
  },
  barScrolled: { borderBottomColor: tokens.border.subtle },
  label: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  manage: { height: LIBRARY_BAR_HEIGHT, justifyContent: "center" },
  pressed: { opacity: 0.7 },
  manageLabel: {
    ...bodyType("semibold"),
    fontSize: 14,
    lineHeight: 18,
    color: tokens.neon.pinkTint,
  },
});
