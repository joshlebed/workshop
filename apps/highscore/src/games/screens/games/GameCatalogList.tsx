// The Add-game screen's single unified list: addable games first (friends'
// games first, then everyone else's), owned games last, never split into
// sections by type (the type chips above narrow it instead). Ruled rows, not
// boxed cards, so the eye runs down icons and names; the right edge says only
// what you can do: "+ Add", or a quiet grey "✓ Added" once the game is yours.
//
// When the omnibox holds a valid game URL not yet in the list (`urlOffer`), an
// inline "Add from link" row in the same geometry lets the player add it in
// one tap (at the top when nothing matched, or right beneath partial host
// matches).

import type { ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from "react-native";
import { bodyType, homeLayout, PixelIcon, PullToRefresh, Text, tokens } from "../../../theme";
import { GameIcon } from "../../components/GameIcon";
import type { AddByUrlOffer, CatalogRow } from "../../lib/catalogSections";

interface GameCatalogListProps {
  rows: CatalogRow[];
  /** Game ids whose add request is in flight (spinner on Add). */
  addingGameIds: string[];
  /** Game ids added this visit: the row's Add turns into a quiet check. */
  addedGameIds: string[];
  onAdd: (row: CatalogRow) => void;
  /** Tap on a row's game → its board / detail. */
  onOpen: (gameId: string) => void;
  /**
   * Pokes v2: every row opens its game's detail, not just owned ones (a game
   * you lack shows there with an Add). The row's Add button stays one tap.
   */
  openAny?: boolean;
  /** Inline "Add from link" row when the omnibox holds an unknown game URL. */
  urlOffer?: AddByUrlOffer | null;
  addingUrl?: boolean;
  onAddUrl?: (rawUrl: string) => void;
  onRefresh: () => Promise<unknown>;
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
  urlOffer = null,
  addingUrl = false,
  onAddUrl,
  onRefresh,
  empty,
  testIDPrefix,
}: GameCatalogListProps) {
  const showOfferTop = urlOffer !== null && rows.length === 0;
  const showOfferBottom = urlOffer !== null && rows.length > 0;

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
            first={index === 0}
            adding={addingGameIds.includes(item.game.id)}
            added={addedGameIds.includes(item.game.id)}
            openAny={openAny}
            onAdd={onAdd}
            onOpen={onOpen}
            testIDPrefix={testIDPrefix}
          />
        )}
        ListHeaderComponent={
          showOfferTop && onAddUrl ? (
            <AddByUrlRow offer={urlOffer} first adding={addingUrl} onAdd={onAddUrl} />
          ) : undefined
        }
        ListFooterComponent={
          showOfferBottom && onAddUrl ? (
            <AddByUrlRow offer={urlOffer} first={false} adding={addingUrl} onAdd={onAddUrl} />
          ) : undefined
        }
        ListEmptyComponent={showOfferTop ? undefined : <View style={styles.empty}>{empty}</View>}
        contentContainerStyle={styles.listContent}
        testID={`${testIDPrefix}-list`}
      />
    </PullToRefresh>
  );
}

function AddByUrlRow({
  offer,
  first,
  adding,
  onAdd,
}: {
  offer: AddByUrlOffer;
  first: boolean;
  adding: boolean;
  onAdd: (rawUrl: string) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Add ${offer.display} from link`}
      aria-busy={adding}
      onPress={() => onAdd(offer.raw)}
      disabled={adding}
      testID="add-game-url-offer-row"
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        !first && styles.rowRule,
        (pressed || hovered) && styles.rowHover,
      ]}
    >
      <View style={[styles.cover, styles.urlCover]}>
        <PixelIcon name="link" size={24} color={tokens.neon.pinkTint} />
      </View>
      <View style={styles.text}>
        <Text numberOfLines={1} style={styles.urlTitle}>
          {offer.display}
        </Text>
        <Text variant="caption" tone="muted" numberOfLines={1}>
          Add game from link
        </Text>
      </View>
      <View style={styles.addBtn} testID="add-game-url-offer-add">
        {adding ? (
          <ActivityIndicator size="small" color={tokens.neon.pink} />
        ) : (
          <>
            <PixelIcon name="plus" size={16} color={tokens.neon.pinkTint} />
            <Text style={styles.addLabel}>Add</Text>
          </>
        )}
      </View>
    </Pressable>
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
  urlCover: {
    borderWidth: tokens.bezel,
    borderColor: tokens.neon.pink,
    backgroundColor: tokens.accent.muted,
  },
  coverImage: { width: COVER, height: COVER, borderRadius: tokens.radius.sm },
  coverGlyph: { fontSize: 22 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: tokens.text.primary },
  // URL host/path stays in Space Grotesk (Press Start 2P is reserved for game
  // names, scores and wordmark per DESIGN.md, and lowercase URLs read clearly).
  urlTitle: {
    ...bodyType("semibold"),
    fontSize: 16,
    lineHeight: 22,
    color: tokens.text.primary,
  },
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
