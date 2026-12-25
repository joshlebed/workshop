// Recent days appear alongside scores on wide screens. The calendar button
// opens the full list of days (newest first). Used by the Games home
// and the per-game board (both share the selected day via state/viewDay).
//
// Controlled: the parent owns `selectedDate` and the fetch keyed off it.
// Future days aren't offered — daily puzzles have no future bucket.

import { type ReactNode, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { bodyType, PixelIcon, Sheet, sectionLabelType, Text, tokens } from "../../theme";
import { daysBack, formatGameDateLabel, shiftDateKey } from "../lib/gameDate";

/** Days offered by default, today inclusive. */
export const DAY_PICKER_LENGTH = 30;

export interface DayPickerProps {
  inline?: boolean;
  /** A board can use its title and date as the button for the same calendar. */
  renderTrigger?: (open: () => void, dayLabel: ReactNode) => ReactNode;
  /** Currently selected day, YYYY-MM-DD. */
  selectedDate: string;
  /** Today's key (YYYY-MM-DD) — the newest option. */
  today: string;
  onSelectDate: (key: string) => void;
  testID?: string;
}

/** "Today", "Yesterday", or "Tue, Nov 4". */
function optionLabel(key: string, today: string): string {
  return formatGameDateLabel(key, today, "short");
}

export function DayPicker({
  selectedDate,
  today,
  onSelectDate,
  inline = false,
  renderTrigger,
  testID = "games-day-picker",
}: DayPickerProps) {
  const [open, setOpen] = useState(false);
  // A board can select a day older than the default window; keep it listed.
  const length = Math.max(DAY_PICKER_LENGTH, daysBack(selectedDate, today) + 1);
  const days: string[] = [];
  for (let i = 0; i < length; i++) days.push(shiftDateKey(today, -i));
  const dayColor = selectedDate === today ? tokens.text.secondary : tokens.neon.pinkTint;
  const dayLabel = (
    <View style={styles.dayLabel}>
      <PixelIcon name="calendar" size={16} color={dayColor} />
      <Text variant="label" style={{ color: dayColor, flexShrink: 1 }}>
        {formatGameDateLabel(selectedDate, today)}
      </Text>
      <PixelIcon name="chevron-down" size={16} color={dayColor} />
    </View>
  );

  function dayOption(key: string, inSidebar: boolean) {
    const selected = selectedDate === key;
    return (
      <Pressable
        key={key}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        onPress={() => {
          if (!selected) onSelectDate(key);
          if (!inSidebar) setOpen(false);
        }}
        testID={inSidebar ? `${testID}-recent-${key}` : `${testID}-${key}`}
        style={({ pressed, hovered }) => [
          styles.option,
          (pressed || hovered) && styles.optionHover,
          selected && styles.optionSelected,
        ]}
      >
        <Text style={[styles.optionLabel, selected && styles.optionLabelSelected]}>
          {optionLabel(key, today)}
        </Text>
        {selected ? <View style={styles.dot} /> : null}
      </Pressable>
    );
  }

  // Keep a selection made from the full calendar visible on the rail.
  const recent = days.slice(0, 7);
  if (!recent.includes(selectedDate)) recent.push(selectedDate);
  return (
    <>
      {inline ? (
        <View style={styles.recent}>
          <Text style={styles.section}>Scores by day</Text>
          {recent.map((key) => dayOption(key, true))}
        </View>
      ) : null}
      {renderTrigger ? (
        renderTrigger(() => setOpen(true), dayLabel)
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Showing ${optionLabel(selectedDate, today)}. Change day`}
          onPress={() => setOpen(true)}
          hitSlop={8}
          testID={testID}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
            inline ? styles.allDays : styles.button,
            (pressed || hovered) && styles.buttonHover,
          ]}
        >
          {inline ? (
            <>
              <PixelIcon name="calendar" size={16} color={tokens.neon.pink} />
              <Text variant="label" tone="link">
                All dates
              </Text>
            </>
          ) : (
            dayLabel
          )}
        </Pressable>
      )}

      <Sheet
        scrollable={false}
        visible={open}
        onRequestClose={() => setOpen(false)}
        testID={`${testID}-sheet`}
      >
        <Text variant="heading" style={styles.sheetTitle}>
          Show scores for
        </Text>
        <ScrollView style={styles.list}>{days.map((key) => dayOption(key, false))}</ScrollView>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    justifyContent: "center",
    flexShrink: 1,
    borderRadius: tokens.radius.sm,
  },
  dayLabel: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs, maxWidth: "100%" },
  buttonHover: { backgroundColor: tokens.bg.elevated },
  sheetTitle: { marginBottom: tokens.space.sm },
  list: { maxHeight: 420, flexShrink: 1 },
  recent: { gap: tokens.space.xs },
  section: {
    ...sectionLabelType(),
    color: tokens.text.secondary,
    marginHorizontal: tokens.space.md,
    marginBottom: tokens.space.sm,
  },
  allDays: {
    minHeight: 44,
    flexDirection: "row",
    gap: tokens.space.sm,
    paddingHorizontal: tokens.space.md,
    alignItems: "center",
    borderRadius: tokens.radius.sm,
  },
  option: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: tokens.space.md,
    paddingHorizontal: tokens.space.md,
    borderRadius: tokens.radius.sm,
  },
  optionSelected: { backgroundColor: tokens.accent.muted },
  optionHover: { backgroundColor: tokens.bg.elevated },
  optionLabel: {
    ...bodyType(),
    fontSize: tokens.font.size.md,
    color: tokens.text.primary,
  },
  optionLabelSelected: { ...bodyType("semibold"), color: tokens.neon.pinkTint },
  dot: {
    width: 8,
    height: 8,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.neon.pink,
  },
});
