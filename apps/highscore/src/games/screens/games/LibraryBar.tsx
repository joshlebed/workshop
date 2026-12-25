// The selected day and Manage library stay pinned above the standings.
// A rule appears below the row once the list has moved.

import { Pressable, StyleSheet, View } from "react-native";
import { bodyType, homeLayout, Text, tokens } from "../../../theme";
import { DayPicker } from "../../components/DayPicker";
import { formatGameDateLabel } from "../../lib/gameDate";
import { useViewDay } from "../../state/viewDay";

const LIBRARY_BAR_HEIGHT = 44;

export function LibraryBar({
  showSidebar,
  scrolled,
  onManage,
}: {
  showSidebar: boolean;
  scrolled: boolean;
  onManage: () => void;
}) {
  const { today, viewDate, setViewDate } = useViewDay();
  return (
    <View style={[styles.bar, scrolled && styles.barScrolled]} testID="games-library-bar">
      {showSidebar ? (
        <Text variant="label" tone="secondary" accessibilityRole="header">
          {formatGameDateLabel(viewDate, today)}
        </Text>
      ) : (
        <DayPicker selectedDate={viewDate} today={today} onSelectDate={setViewDate} />
      )}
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
    minHeight: LIBRARY_BAR_HEIGHT,
    gap: tokens.space.lg,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: homeLayout.horizontalInset,
    borderBottomWidth: 1,
    borderBottomColor: "transparent",
  },
  barScrolled: { borderBottomColor: tokens.border.subtle },
  manage: { height: LIBRARY_BAR_HEIGHT, justifyContent: "center" },
  pressed: { opacity: 0.7 },
  manageLabel: {
    ...bodyType("semibold"),
    fontSize: 14,
    lineHeight: 18,
    color: tokens.neon.pinkTint,
  },
});
