// The Add games screen's list: one list of games, what your friends play first,
// then what everyone plays, never split into sections (`sortCatalogRows`; the
// chips above it narrow it instead). Each row is one-tap addable. Ruled rows,
// not boxed cards, so the eye runs down icons and names; the right edge says
// only what you can do: Add, or a check once the game is yours. Under the name,
// what the game is (type and site), then who plays it. Tapping a row opens it.
//
// Adding by link is one more row in the same shape (`LinkRow`): the search box
// holds a link no game is at, so the link itself is a row (site and path) with
// the same Add. That is the only way to add by link.
// Data, ordering, filtering and the add mutations live at the call site
// (AddGame); this file only renders.

import type { ReactElement, ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from "react-native";
import { bodyType, homeLayout, PixelIcon, PullToRefresh, Text, tokens } from "../../../theme";
import { GameIcon } from "../../components/GameIcon";
import { type CatalogLinkOffer, type CatalogRow, gameAboutLine } from "../../lib/catalogSections";

interface GameCatalogListProps {
  wide: boolean;
  rows: CatalogRow[];
  /** Game ids whose add request is in flight (spinner on Add). */
  addingGameIds: string[];
  /** Game ids added this visit: the row's Add turns into a lit check. */
  addedGameIds: string[];
  onAdd: (row: CatalogRow) => void;
  /**
   * Tap on a row → its game's detail, owned or not (a game you lack shows
   * there with an Add). The row's Add button stays one tap.
   */
  onOpen: (gameId: string) => void;
  /** The link in the search box, when no game is at it; `onAddLink` adds it. */
  link: CatalogLinkOffer | null;
  addingLink: boolean;
  onAddLink: () => void;
  onRefresh: () => Promise<unknown>;
  /**
   * Rendered in place of the rows when there are none (loading, empty, error,
   * no match); null when a link row is the whole answer.
   */
  empty: ReactNode;
  /** Rendered after the last row. */
  end: ReactElement | undefined;
  /** The home-indicator inset: the list runs to the bottom of the screen. */
  bottomInset: number;
  /** testID stem → `${testIDPrefix}-row-${id}` / `-add-${id}` / `-list`. */
  testIDPrefix: string;
}

export function GameCatalogList({
  wide,
  rows,
  addingGameIds,
  addedGameIds,
  onAdd,
  onOpen,
  link,
  addingLink,
  onAddLink,
  onRefresh,
  empty,
  end,
  bottomInset,
  testIDPrefix,
}: GameCatalogListProps) {
  const columns = wide ? 2 : 1;
  return (
    <PullToRefresh onRefresh={onRefresh}>
      <FlatList
        // FlatList fixes its column count at mount. Keep the query and add state above it.
        key={columns}
        numColumns={columns}
        columnWrapperStyle={wide ? styles.pair : undefined}
        data={rows}
        keyExtractor={(row) => row.game.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        renderItem={({ item, index }) => (
          <View style={wide ? styles.cell : undefined}>
            <CatalogRowView
              row={item}
              first={index < columns && link?.position !== "first"}
              adding={addingGameIds.includes(item.game.id)}
              added={addedGameIds.includes(item.game.id)}
              onAdd={onAdd}
              onOpen={onOpen}
              testIDPrefix={testIDPrefix}
            />
          </View>
        )}
        ListHeaderComponent={
          link?.position === "first" ? (
            <LinkRow link={link} adding={addingLink} onAdd={onAddLink} first />
          ) : undefined
        }
        ListEmptyComponent={empty ? <View style={styles.empty}>{empty}</View> : undefined}
        ListFooterComponent={
          link?.position === "last" ? (
            <LinkRow link={link} adding={addingLink} onAdd={onAddLink} first={rows.length === 0} />
          ) : (
            end
          )
        }
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: tokens.space.xl + bottomInset },
        ]}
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
  onAdd,
  onOpen,
  testIDPrefix,
}: {
  row: CatalogRow;
  first: boolean;
  adding: boolean;
  added: boolean;
  onAdd: (row: CatalogRow) => void;
  onOpen: (gameId: string) => void;
  testIDPrefix: string;
}) {
  const { game } = row;
  const owned = row.inMyGames || added;
  const about = gameAboutLine(game);
  return (
    <Pressable
      // No button role: the row holds the Add button, and a <button> can't
      // hold another on web. The name is the row's label.
      accessibilityLabel={game.title}
      accessibilityHint={[about, row.subtitle].filter(Boolean).join(". ") || undefined}
      onPress={() => onOpen(game.id)}
      testID={`${testIDPrefix}-row-${game.id}`}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        !first && styles.rowRule,
        (pressed || hovered) && styles.rowHover,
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
        <Text variant="game" numberOfLines={2} style={styles.title}>
          {game.title}
        </Text>
        {about ? (
          <Text
            variant="caption"
            tone="secondary"
            numberOfLines={1}
            testID={`${testIDPrefix}-about-${game.id}`}
          >
            {about}
          </Text>
        ) : null}
        {row.subtitle ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {row.subtitle}
          </Text>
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
        <AddButton
          label={`Add ${game.title}`}
          adding={adding}
          onPress={() => onAdd(row)}
          testID={`${testIDPrefix}-add-${game.id}`}
        />
      )}
    </Pressable>
  );
}

function AddButton({
  label,
  adding,
  onPress,
  testID,
}: {
  label: string;
  adding: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-busy={adding}
      onPress={onPress}
      disabled={adding}
      testID={testID}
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
  );
}

/**
 * The link in the search box as a row: the site where a game's name would be
 * (it has no name until the server reads the page), the same Add at the right.
 * Once added, the game it became takes this row's place as an ordinary row.
 */
function LinkRow({
  link,
  adding,
  onAdd,
  first,
}: {
  link: CatalogLinkOffer;
  adding: boolean;
  onAdd: () => void;
  first: boolean;
}) {
  return (
    <View style={[styles.row, !first && styles.rowRule]} testID="add-game-link-row">
      <View style={styles.cover}>
        <PixelIcon name="link" size={24} color={tokens.text.secondary} />
      </View>
      <View style={styles.text}>
        <Text style={styles.linkHost} numberOfLines={1}>
          {link.host}
        </Text>
        {link.path ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {link.path}
          </Text>
        ) : null}
      </View>
      <AddButton
        label={`Add ${link.host}${link.path ?? ""} as a game`}
        adding={adding}
        onPress={onAdd}
        testID="add-game-link-add"
      />
    </View>
  );
}

const COVER = 44;
// The trailing cell is one width in every state, so names line up and a row
// doesn't reflow when Add turns into a check.
const TRAILING = 84;

const styles = StyleSheet.create({
  pair: { justifyContent: "space-between" },
  cell: { width: "48%" },
  listContent: {
    paddingHorizontal: homeLayout.horizontalInset,
    paddingTop: tokens.space.xs,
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
  coverGlyph: { fontSize: 22, lineHeight: 29 },
  // The same slot as a cover, with no tile: this row is not a game.
  linkGlyph: { width: COVER, height: COVER, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, minWidth: 0, gap: 2 },
  linkHost: { ...bodyType("semibold"), fontSize: 15, lineHeight: 20, color: tokens.text.primary },
  title: { color: tokens.text.primary },
  addBtn: {
    width: TRAILING,
    minHeight: 44,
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
    minHeight: 44,
    flexDirection: "row",
    gap: tokens.space.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  stateText: { ...bodyType("semibold"), fontSize: 14, lineHeight: 18, color: tokens.text.muted },
});
