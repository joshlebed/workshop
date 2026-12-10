// The Add-game screen's list: games grouped by game type
// (`groupCatalogRows`), each row one-tap addable. Ruled rows, not boxed cards,
// so the eye runs down icons and names; the right edge says only what you can
// do: Add, or a check once the game is yours. Tapping a row opens the game.
// Data, grouping, filtering and the add mutation live at the call site
// (AddGame); this file only renders.

import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, SectionList, StyleSheet, View } from "react-native";
import {
  bodyType,
  homeLayout,
  PixelIcon,
  PullToRefresh,
  sectionLabelType,
  Text,
  tokens,
} from "../../../theme";
import { GameIcon } from "../../components/GameIcon";
import type { CatalogRow, CatalogSection } from "../../lib/catalogSections";

interface GameCatalogListProps {
  sections: CatalogSection[];
  /** Game ids whose add request is in flight (spinner on Add). */
  addingGameIds: string[];
  /** Game ids added this visit: the row's Add turns into a lit check. */
  addedGameIds: string[];
  onAdd: (row: CatalogRow) => void;
  /** Tap on a row's game → its board / detail. */
  onOpen: (gameId: string) => void;
  /**
   * Pokes v2: every row opens its game's detail, not just owned ones (a game
   * you lack shows there with an Add). The row's Add button stays one tap.
   */
  openAny?: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  /** Rendered in place of the sections when there are none (loading, empty, error, no match). */
  empty: ReactNode;
  /** testID stem → `${testIDPrefix}-row-${id}` / `-add-${id}` / `-section-${category}`. */
  testIDPrefix: string;
}

export function GameCatalogList({
  sections,
  addingGameIds,
  addedGameIds,
  onAdd,
  onOpen,
  openAny = false,
  refreshing,
  onRefresh,
  empty,
  testIDPrefix,
}: GameCatalogListProps) {
  return (
    <PullToRefresh refreshing={refreshing} onRefresh={onRefresh}>
      <SectionList
        sections={sections}
        keyExtractor={(row) => row.game.id}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeader} testID={`${testIDPrefix}-section-${section.category}`}>
            <Text style={styles.sectionLabel}>{section.title}</Text>
            <Text style={styles.sectionCount}>{section.data.length}</Text>
          </View>
        )}
        renderItem={({ item, index }) => (
          <CatalogRowView
            row={item}
            first={index === 0}
            adding={addingGameIds.includes(item.game.id)}
            added={addedGameIds.includes(item.game.id)}
            openAny={openAny}
            onAdd={onAdd}
            onOpen={onOpen}
            testIDPrefix={testIDPrefix}
          />
        )}
        ListEmptyComponent={<View style={styles.empty}>{empty}</View>}
        contentContainerStyle={styles.listContent}
        testID={`${testIDPrefix}-list`}
      />
    </PullToRefresh>
  );
}

function CatalogRowView({
  row,
  first,
  adding,
  added,
  openAny,
  onAdd,
  onOpen,
  testIDPrefix,
}: {
  row: CatalogRow;
  first: boolean;
  adding: boolean;
  added: boolean;
  openAny: boolean;
  onAdd: (row: CatalogRow) => void;
  onOpen: (gameId: string) => void;
  testIDPrefix: string;
}) {
  const { game } = row;
  const owned = row.inMyGames || added;
  const opens = owned || openAny;
  return (
    <Pressable
      // No button role: the row holds the Add button, and a <button> can't
      // hold another on web. The name is the row's label.
      accessibilityLabel={game.title}
      accessibilityHint={row.subtitle ?? undefined}
      onPress={opens ? () => onOpen(game.id) : undefined}
      disabled={!opens}
      testID={`${testIDPrefix}-row-${game.id}`}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        !first && styles.rowRule,
        opens && (pressed || hovered) && styles.rowHover,
      ]}
    >
      <View style={styles.cover}>
        <GameIcon
          gameId={game.id}
          style={styles.coverImage}
          fallback={<Text style={styles.coverGlyph}>🎮</Text>}
        />
      </View>
      <View style={styles.text}>
        <Text variant="game" numberOfLines={1} style={styles.title}>
          {game.title}
        </Text>
        {row.subtitle ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {row.subtitle}
          </Text>
        ) : null}
      </View>
      {added ? (
        // Added on this visit: the one lit moment on the row.
        <View
          style={styles.state}
          testID={`${testIDPrefix}-added-${game.id}`}
          accessibilityLabel="Added"
        >
          <PixelIcon name="check" size={16} color={tokens.neon.chartreuse} />
          <Text style={[styles.stateText, styles.stateTextAdded]}>Added</Text>
        </View>
      ) : row.inMyGames ? (
        <View
          style={styles.state}
          testID={`${testIDPrefix}-owned-${game.id}`}
          accessibilityLabel="In your games"
        >
          <PixelIcon name="check" size={16} color={tokens.text.muted} />
          <Text style={styles.stateText}>Yours</Text>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Add ${game.title}`}
          aria-busy={adding}
          onPress={() => onAdd(row)}
          disabled={adding}
          testID={`${testIDPrefix}-add-${game.id}`}
          hitSlop={8}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
            styles.addBtn,
            (pressed || hovered) && styles.addBtnHover,
          ]}
        >
          {adding ? (
            <ActivityIndicator size="small" color={tokens.neon.pink} />
          ) : (
            <>
              <PixelIcon name="plus" size={16} color={tokens.neon.pinkTint} />
              <Text style={styles.addLabel}>Add</Text>
            </>
          )}
        </Pressable>
      )}
    </Pressable>
  );
}

const COVER = 44;
// The trailing cell is one width in every state, so names line up and a row
// doesn't reflow when Add turns into a check.
const TRAILING = 84;

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: homeLayout.horizontalInset,
    paddingBottom: tokens.space.xl,
    flexGrow: 1,
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    paddingTop: tokens.space.xl,
    paddingBottom: tokens.space.xs,
  },
  sectionLabel: { ...sectionLabelType(), color: tokens.text.secondary },
  sectionCount: { ...sectionLabelType(), color: tokens.text.secondary, opacity: 0.7 },
  empty: { flex: 1, justifyContent: "center", paddingVertical: tokens.space.xl },
  row: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingVertical: tokens.space.md,
    // The press fill bleeds a little past the text column.
    marginHorizontal: -tokens.space.sm,
    paddingHorizontal: tokens.space.sm,
    borderRadius: tokens.radius.sm,
  },
  rowRule: { borderTopWidth: 1, borderTopColor: tokens.border.subtle },
  rowHover: { backgroundColor: tokens.bg.surface },
  cover: {
    width: COVER,
    height: COVER,
    borderRadius: tokens.radius.sm,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: tokens.bg.surface,
  },
  coverImage: { width: COVER, height: COVER, borderRadius: tokens.radius.sm },
  coverGlyph: { fontSize: 22 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: tokens.text.primary },
  addBtn: {
    width: TRAILING,
    height: 36,
    flexDirection: "row",
    gap: tokens.space.xs,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.neon.pink,
    backgroundColor: tokens.accent.muted,
  },
  addBtnHover: { backgroundColor: `${tokens.accent.default}33` },
  addLabel: { ...bodyType("semibold"), fontSize: 15, lineHeight: 20, color: tokens.neon.pinkTint },
  state: {
    width: TRAILING,
    height: 36,
    flexDirection: "row",
    gap: tokens.space.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  stateText: { ...bodyType("semibold"), fontSize: 14, lineHeight: 18, color: tokens.text.muted },
  stateTextAdded: { color: tokens.neon.chartreuse },
});
