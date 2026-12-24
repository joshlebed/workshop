// Above the Manage library list: the search field, then one row that scrolls
// sideways with the Sort button and Find games' chips. The screen owns the
// state (`LibraryViewState`); the rules are in `lib/manageLibrary.ts`.

import { useRef } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View } from "react-native";
import { bodyType, Chip, homeLayout, PixelIcon, Text, tokens } from "../../../theme";
import { SearchField } from "../../components/SearchField";
import {
  type LibraryChipKey,
  type LibrarySort,
  type LibraryViewState,
  sortLabel,
} from "../../lib/manageLibrary";

// A 32pt box in a 44pt row: the row's padding is part of the tap target.
const TARGET_PAD = 6;
const CHIP_SLOP = { top: TARGET_PAD, bottom: TARGET_PAD };

export function LibraryControls({
  view,
  sort,
  chips,
  activeChip,
  onQuery,
  onChip,
  onOpenSort,
}: {
  view: LibraryViewState;
  /** The sort in effect. */
  sort: LibrarySort;
  chips: readonly { key: LibraryChipKey; label: string }[];
  activeChip: LibraryChipKey | null;
  onQuery: (query: string) => void;
  onChip: (chip: LibraryChipKey | null) => void;
  onOpenSort: () => void;
}) {
  // A chosen chip is scrolled into view so it never sits half off the edge.
  const scroller = useRef<ScrollViewInstance>(null);
  const chipX = useRef(new Map<LibraryChipKey, number>());
  const pick = (next: LibraryChipKey | null) => {
    onChip(next);
    const x = next ? (chipX.current.get(next) ?? 0) : 0;
    scroller.current?.scrollTo({ x: Math.max(0, x - homeLayout.horizontalInset), animated: true });
  };
  const label = sortLabel(sort, view.reversed);
  const on = sort !== "manual";

  return (
    <View>
      <View style={styles.searchRow}>
        <SearchField
          value={view.query}
          onChange={onQuery}
          placeholder="Search your games"
          testID="manage-library-search"
          style={styles.search}
        />
      </View>
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={styles.scroll}
        contentContainerStyle={styles.row}
        testID="manage-library-chips"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Sort: ${label}`}
          onPress={onOpenSort}
          style={styles.sortTarget}
          testID="manage-library-sort"
        >
          {({ pressed }) => (
            <View style={[styles.sort, on && styles.sortOn, pressed && styles.sortPressed]}>
              <Text variant="label" tone="secondary">
                Sort
              </Text>
              <Text variant="label" style={[styles.sortLabel, on && styles.sortLabelOn]}>
                {label}
              </Text>
              <PixelIcon
                name="chevron-down"
                size={16}
                color={on ? tokens.neon.pinkTint : tokens.text.secondary}
              />
            </View>
          )}
        </Pressable>
        <View style={styles.divider} />
        <Chip
          label="All"
          selected={activeChip === null}
          onPress={() => pick(null)}
          hitSlop={CHIP_SLOP}
          testID="manage-library-chip-all"
        />
        {chips.map((c) => (
          <Chip
            key={c.key}
            label={c.label}
            selected={activeChip === c.key}
            onPress={() => pick(activeChip === c.key ? null : c.key)}
            onLayout={(e) => chipX.current.set(c.key, e.nativeEvent.layout.x)}
            hitSlop={CHIP_SLOP}
            testID={`manage-library-chip-${c.key}`}
          />
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  searchRow: { paddingHorizontal: homeLayout.horizontalInset },
  search: { backgroundColor: tokens.bg.surface },
  // flexGrow 0: a horizontal ScrollView in a column otherwise takes a share
  // of the screen's height on web.
  scroll: { flexGrow: 0, flexShrink: 0 },
  row: {
    alignItems: "center",
    gap: tokens.space.sm,
    paddingHorizontal: homeLayout.horizontalInset,
    paddingTop: tokens.space.xs,
  },
  sortTarget: { minHeight: 44, justifyContent: "center" },
  sort: {
    minHeight: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    paddingLeft: tokens.space.md,
    paddingRight: tokens.space.sm,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  sortOn: { borderColor: tokens.neon.pink, backgroundColor: tokens.accent.muted },
  sortPressed: { opacity: 0.7 },
  sortLabel: { ...bodyType("semibold") },
  sortLabelOn: { color: tokens.neon.pinkTint },
  divider: { width: tokens.bezel, height: 24, backgroundColor: tokens.border.subtle },
});
