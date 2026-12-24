// "Sort by" in Manage library. A choice closes the sheet and applies from
// `onClosed`, so the rows here never change while it slides away.

import { useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { bodyType, PixelIcon, Sheet, Text, tokens } from "../../../theme";
import {
  type LibrarySort,
  type librarySortOptions,
  reverseSortLabel,
} from "../../lib/manageLibrary";

interface SortChoice {
  sort: LibrarySort;
  reversed: boolean;
}

export function SortSheet({
  visible,
  options,
  sort,
  reversed,
  onChoose,
  onClose,
}: SortChoice & {
  visible: boolean;
  options: ReturnType<typeof librarySortOptions>;
  onChoose: (choice: SortChoice) => void;
  onClose: () => void;
}) {
  const chosen = useRef<SortChoice | null>(null);
  const choose = (choice: SortChoice) => {
    chosen.current = choice;
    onClose();
  };
  const reverse = reverseSortLabel(sort, reversed);

  return (
    <Sheet
      visible={visible}
      onRequestClose={onClose}
      onClosed={() => {
        const choice = chosen.current;
        chosen.current = null;
        if (choice) onChoose(choice);
      }}
      testID="library-sort-sheet"
    >
      <View style={styles.content}>
        <Text variant="heading" accessibilityRole="header" style={styles.title}>
          Sort by
        </Text>
        {options.map((o) => {
          const selected = o.key === sort;
          return (
            <Pressable
              key={o.key}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={`${o.title}. ${o.caption}`}
              onPress={() => choose({ sort: o.key, reversed: false })}
              style={({ pressed, hovered }) => [
                styles.row,
                (pressed || hovered) && styles.rowPressed,
              ]}
              testID={`library-sort-${o.key}`}
            >
              <View style={styles.text}>
                <Text style={[styles.label, selected && styles.selected]}>{o.title}</Text>
                <Text variant="caption" tone="secondary">
                  {o.caption}
                </Text>
              </View>
              {selected ? <PixelIcon name="check" size={24} color={tokens.neon.pink} /> : null}
            </Pressable>
          );
        })}
        {reverse ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => choose({ sort, reversed: !reversed })}
            style={({ pressed, hovered }) => [
              styles.row,
              styles.reverse,
              (pressed || hovered) && styles.rowPressed,
            ]}
            testID="library-sort-reverse"
          >
            <PixelIcon name="reload" size={24} color={tokens.text.secondary} />
            <Text style={styles.label}>{reverse}</Text>
          </Pressable>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: tokens.space.xs },
  title: { marginBottom: tokens.space.xs },
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingHorizontal: tokens.space.sm,
    marginHorizontal: -tokens.space.sm,
    borderRadius: tokens.radius.sm,
  },
  rowPressed: { backgroundColor: tokens.bg.raised },
  reverse: { minHeight: 48 },
  text: { flex: 1, minWidth: 0 },
  label: { ...bodyType("medium"), fontSize: 16, lineHeight: 22, color: tokens.text.primary },
  selected: { color: tokens.neon.pink },
});
