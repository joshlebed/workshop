// The one line between the controls and the list: how to reorder, or why that
// is off. Its height is fixed so the list does not jump when a sort is chosen.

import { Platform, Pressable, StyleSheet, View } from "react-native";
import { bodyType, homeLayout, Text, tokens } from "../../../theme";
import {
  LIBRARY_HINT_TOUCH,
  LIBRARY_HINT_WEB,
  type LibraryView,
  narrowedHint,
  sortedHint,
} from "../../lib/manageLibrary";

export function LibraryStatusLine({
  view,
  reversed,
  total,
  onUseOrder,
}: {
  view: LibraryView;
  reversed: boolean;
  /** Games in the library, shown or not. */
  total: number;
  onUseOrder: () => void;
}) {
  const sorted = view.sort !== "manual";
  const line = sorted
    ? sortedHint(view.sort, reversed)
    : view.narrowed
      ? narrowedHint(view.games.length, total)
      : Platform.OS === "web"
        ? LIBRARY_HINT_WEB
        : LIBRARY_HINT_TOUCH;
  return (
    <View style={styles.row}>
      <Text variant="caption" tone="muted" style={styles.line} testID="manage-library-hint">
        {line}
      </Text>
      {sorted ? (
        <Pressable
          accessibilityRole="button"
          onPress={onUseOrder}
          style={styles.target}
          testID="manage-library-use-order"
        >
          {({ pressed }) => (
            <View style={[styles.button, pressed && styles.pressed]}>
              <Text style={styles.label}>Use as my order</Text>
            </View>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    paddingHorizontal: homeLayout.horizontalInset,
  },
  line: { flex: 1, minWidth: 0 },
  // A 32pt box in a 44pt target.
  target: { minHeight: 44, justifyContent: "center" },
  button: {
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: tokens.space.sm,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.neon.pink,
    backgroundColor: tokens.accent.muted,
  },
  pressed: { opacity: 0.7 },
  label: { ...bodyType("semibold"), fontSize: 13, lineHeight: 18, color: tokens.neon.pinkTint },
});
