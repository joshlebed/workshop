// Friend-game discovery list (G3, issue #293) — a presentational column of
// "games your friends play that you haven't added", each one-tap addable.
// Shared by three surfaces: the + add-game sheet (suggestions above the URL
// field), the Games-home "friends but no games" empty state, and the
// post-accept picker. Data + add mutations live at the call site; this file
// only renders rows and reports taps.

import type { DiscoveryGame } from "@workshop/shared/games";
import { useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from "react-native";
import { bodyType, Text, tokens } from "../../../theme";
import { friendsPlayLine } from "../../lib/catalogSections";

interface FriendGameSuggestionsProps {
  games: DiscoveryGame[];
  /** Game ids whose add request is currently in flight (spinner on Add). */
  addingGameIds: string[];
  /** Game ids added this session — the row reads "Added" in place of the button. */
  addedGameIds: string[];
  onAdd: (game: DiscoveryGame) => void;
  /**
   * Hide the per-row "Sam plays" line. Used by the post-accept picker, where
   * a single friend's name already heads the section so repeating it on every
   * row reads as noise.
   */
  hideFriendLine?: boolean;
  /** testID stem → `${testIDPrefix}-row-${id}` / `${testIDPrefix}-add-${id}`. */
  testIDPrefix: string;
}

export function FriendGameSuggestions({
  games,
  addingGameIds,
  addedGameIds,
  onAdd,
  hideFriendLine = false,
  testIDPrefix,
}: FriendGameSuggestionsProps) {
  return (
    <View>
      {games.map((dg) => {
        const adding = addingGameIds.includes(dg.game.id);
        const added = addedGameIds.includes(dg.game.id);
        // Games already in My Games (only present in the `includeOwned` feed)
        // stay in the ranked list for context but aren't addable.
        const owned = dg.inMyGames;
        return (
          <View key={dg.game.id} style={styles.row} testID={`${testIDPrefix}-row-${dg.game.id}`}>
            <GameCover iconUrl={dg.game.iconUrl} />
            <View style={styles.text}>
              <Text variant="game" numberOfLines={1} style={styles.title}>
                {dg.game.title}
              </Text>
              {hideFriendLine ? null : (
                <Text variant="caption" tone="muted" numberOfLines={1}>
                  {friendsPlayLine(dg.friends) ?? "A friend plays this"}
                </Text>
              )}
            </View>
            {owned ? (
              <View style={styles.addedPill} testID={`${testIDPrefix}-owned-${dg.game.id}`}>
                <Text variant="label" style={styles.addedText} numberOfLines={1}>
                  In your games
                </Text>
              </View>
            ) : added ? (
              <View style={styles.addedPill} testID={`${testIDPrefix}-added-${dg.game.id}`}>
                <Text variant="label" style={styles.addedText}>
                  Added
                </Text>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Add ${dg.game.title}`}
                onPress={() => onAdd(dg)}
                disabled={adding}
                testID={`${testIDPrefix}-add-${dg.game.id}`}
                hitSlop={6}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                  styles.addBtn,
                  (pressed || hovered) && styles.addBtnHover,
                  adding && styles.addBtnBusy,
                ]}
              >
                {adding ? (
                  <ActivityIndicator size="small" color={tokens.accent.default} />
                ) : (
                  <Text variant="label" style={styles.addLabel}>
                    Add
                  </Text>
                )}
              </Pressable>
            )}
          </View>
        );
      })}
    </View>
  );
}

const COVER = 40;

/** The game's icon, or the stock glyph when it has none or it fails to load. */
function GameCover({ iconUrl }: { iconUrl: string | null }) {
  const [failed, setFailed] = useState(false);
  return (
    <View style={styles.cover}>
      {iconUrl && !failed ? (
        <Image
          source={{ uri: iconUrl }}
          style={styles.coverImage}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <Text style={styles.coverGlyph}>🎮</Text>
      )}
    </View>
  );
}

// Ruled, not boxed (DESIGN.md): a stack of identical rows is separated by
// hairlines, so the only bezel in a row is its Add button.
const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    minHeight: 60,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tokens.border.default,
  },
  cover: {
    width: COVER,
    height: COVER,
    borderRadius: tokens.radius.sm,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  coverImage: { width: COVER, height: COVER, borderRadius: tokens.radius.sm },
  coverGlyph: { fontSize: 20 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: tokens.text.primary },
  addBtn: {
    minWidth: 64,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.sm,
    borderRadius: tokens.radius.sm,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: tokens.bezel,
    borderColor: tokens.neon.pink,
  },
  addBtnHover: { backgroundColor: tokens.accent.muted },
  addBtnBusy: { opacity: 0.8 },
  addLabel: {
    ...bodyType("semibold"),
    color: tokens.neon.pinkTint,
  },
  addedPill: {
    minWidth: 64,
    paddingHorizontal: tokens.space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  addedText: {
    ...bodyType("semibold"),
    color: tokens.text.muted,
  },
});
