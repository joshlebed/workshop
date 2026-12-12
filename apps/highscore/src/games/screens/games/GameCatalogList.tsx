// The Add-game screen's list: one list of games, what your friends play first,
// then what everyone plays, never split into sections (`sortCatalogRows`; the
// chips above it narrow it instead). Each row is one-tap addable. Ruled rows,
// not boxed cards, so the eye runs down icons and names; the right edge says
// only what you can do: Add, or a check once the game is yours. Tapping a row
// opens the game.
//
// Adding by link is two more rows in the same shape, never a second input:
//   - `LinkRow`: the search box holds a link no game is at, so the link itself
//     is a row ("playplain.app · Add this link as a game") with the same Add.
//   - `CantFindRow`: always the last row. It sends the player to the search
//     box, which is where a link goes.
// Data, ordering, filtering and the add mutations live at the call site
// (AddGame); this file only renders.

import type { ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from "react-native";
import { bodyType, homeLayout, PixelIcon, PullToRefresh, Text, tokens } from "../../../theme";
import { GameIcon } from "../../components/GameIcon";
import type { CatalogLinkOffer, CatalogRow } from "../../lib/catalogSections";

interface GameCatalogListProps {
  rows: CatalogRow[];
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
  /** The link in the search box, when no game is at it; `onAddLink` adds it. */
  link: CatalogLinkOffer | null;
  addingLink: boolean;
  onAddLink: () => void;
  /** Shows the "Can't find your game?" row at the end of the list; null hides it. */
  onCantFind: (() => void) | null;
  onRefresh: () => Promise<unknown>;
  /**
   * Rendered in place of the rows when there are none (loading, empty, error,
   * no match); null when a link row is the whole answer.
   */
  empty: ReactNode;
  /** The home-indicator inset: the list runs to the bottom of the screen. */
  bottomInset: number;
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
  link,
  addingLink,
  onAddLink,
  onCantFind,
  onRefresh,
  empty,
  bottomInset,
  testIDPrefix,
}: GameCatalogListProps) {
  return (
    <PullToRefresh onRefresh={onRefresh}>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.game.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        renderItem={({ item, index }) => (
          <CatalogRowView
            row={item}
            first={index === 0 && link?.position !== "first"}
            adding={addingGameIds.includes(item.game.id)}
            added={addedGameIds.includes(item.game.id)}
            openAny={openAny}
            onAdd={onAdd}
            onOpen={onOpen}
            testIDPrefix={testIDPrefix}
          />
        )}
        ListHeaderComponent={
          link?.position === "first" ? (
            <LinkRow link={link} adding={addingLink} onAdd={onAddLink} first />
          ) : undefined
        }
        ListEmptyComponent={empty ? <View style={styles.empty}>{empty}</View> : undefined}
        ListFooterComponent={
          <>
            {link?.position === "last" ? (
              <LinkRow
                link={link}
                adding={addingLink}
                onAdd={onAddLink}
                first={rows.length === 0}
              />
            ) : null}
            {onCantFind ? <CantFindRow onPress={onCantFind} /> : null}
          </>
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
        <Text variant="caption" tone="muted" numberOfLines={1}>
          Add this link as a game
        </Text>
      </View>
      <AddButton
        label={`Add ${link.host} as a game`}
        adding={adding}
        onPress={onAdd}
        testID="add-game-link-add"
      />
    </View>
  );
}

/** The list's standing last row: the way to a game that isn't in it. */
function CantFindRow({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Can't find your game? Add it by link"
      onPress={onPress}
      testID="add-game-cant-find"
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        styles.rowRule,
        (pressed || hovered) && styles.rowHover,
      ]}
    >
      <View style={styles.linkGlyph}>
        <PixelIcon name="link" size={24} color={tokens.text.secondary} />
      </View>
      <View style={styles.text}>
        <Text variant="body" tone="secondary" numberOfLines={1}>
          Can't find your game?
        </Text>
        <Text style={styles.cantFindAction} numberOfLines={1}>
          Add it by link
        </Text>
      </View>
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
  // The same slot as a cover, with no tile: this row is not a game.
  linkGlyph: { width: COVER, height: COVER, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, minWidth: 0, gap: 2 },
  linkHost: { ...bodyType("semibold"), fontSize: 15, lineHeight: 20, color: tokens.text.primary },
  cantFindAction: {
    ...bodyType("semibold"),
    fontSize: 14,
    lineHeight: 18,
    color: tokens.neon.pinkTint,
  },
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
});
