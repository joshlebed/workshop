// The Add-game screen's list: one list of games, most played first, never
// split into sections by type (`sortCatalogRows`; the type chips above it
// narrow it instead). Each row is one-tap addable. Ruled rows, not boxed cards,
// so the eye runs down icons and names; the right edge says only what you can
// do: Add, or a check once the game is yours. Tapping a row opens the game.
// Data, grouping, filtering and the add mutation live at the call site
// (AddGame); this file only renders.

import type { ReactElement, ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from "react-native";
import { bodyType, homeLayout, PixelIcon, PullToRefresh, Text, tokens } from "../../../theme";
import { GameIcon } from "../../components/GameIcon";
import type { CatalogRow } from "../../lib/catalogSections";

interface GameCatalogListProps {
  rows: CatalogRow[];
  /** Game ids whose add request is in flight (spinner on Add). */
  addingGameIds: string[];
  /** Game ids added this visit: the row's Add turns into a grey check. */
  addedGameIds: string[];
  onAdd: (row: CatalogRow) => void;
  /** Tap on a row's game → its board / detail. */
  onOpen: (gameId: string) => void;
  /**
   * Pokes v2: every row opens its game's detail, not just owned ones (a game
   * you lack shows there with an Add). The row's Add button stays one tap.
   */
  openAny?: boolean;
  onRefresh: () => Promise<unknown>;
  header: ReactElement;
  /** Rendered in place of the rows when there are none (loading, empty, error, no match). */
  empty: ReactNode;
  /** testID stem → `${testIDPrefix}-row-${id}` / `-add-${id}` / `-list`. */
  testIDPrefix: string;
}

export function GameCatalogList({
  rows,
  addingGameIds,
  addedGameIds,
  onAdd,
  onOpen,
  openAny = false,
  onRefresh,
  header,
  empty,
  testIDPrefix,
}: GameCatalogListProps) {
  return (
    <PullToRefresh onRefresh={onRefresh}>
      <FlatList
        ListHeaderComponent={header}
        showsVerticalScrollIndicator={false}
        data={rows}
        keyExtractor={(row) => row.game.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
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
          <View style={styles.subtitle}>
            {row.source === "friends" ? (
              <PixelIcon name="users" color={tokens.text.secondary} size={16} />
            ) : null}
            <Text variant="caption" tone="secondary" style={styles.subtitleText} numberOfLines={1}>
              {row.subtitle}
            </Text>
          </View>
        ) : null}
      </View>
      {owned ? (
        // Added on this visit or before: one quiet grey "✓ Added" either way.
        <View
          style={styles.state}
          testID={`${testIDPrefix}-${added ? "added" : "owned"}-${game.id}`}
          accessibilityLabel="Added"
        >
          <PixelIcon name="check" size={16} color={tokens.text.muted} />
          <Text style={styles.stateText}>Added</Text>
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
    paddingTop: tokens.space.xs,
    paddingBottom: tokens.space.xl,
    flexGrow: 1,
  },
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
  subtitle: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs },
  subtitleText: { flexShrink: 1, fontSize: 13 },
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
  addLabel: { ...bodyType("semibold"), fontSize: 16, lineHeight: 20, color: tokens.neon.pinkTint },
  state: {
    width: TRAILING,
    height: 36,
    flexDirection: "row",
    gap: tokens.space.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  stateText: { ...bodyType("semibold"), fontSize: 14, lineHeight: 18, color: tokens.text.muted },
});
