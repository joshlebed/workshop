// One game in Manage library: icon, name, a quiet second line and, at the
// right, whatever the list puts there (the drag grip, while reordering is on). Presentation only; the
// native and web lists wrap it in their own gestures.

import type { MyGame } from "@workshop/shared/games";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text, tokens } from "../../../theme";
import { GameIcon } from "../../components/GameIcon";
import { LIBRARY_ROW_HEIGHT } from "../../lib/manageLibrary";

const COVER = 40;

export function LibraryRow({
  game,
  line,
  trailing,
  marked,
  lifted,
}: {
  game: MyGame;
  /** The quiet second line; empty for none. */
  line: string;
  trailing: ReactNode;
  /** The row this screen was opened at. */
  marked?: boolean;
  /** Being dragged. */
  lifted?: boolean;
}) {
  return (
    <View
      style={[styles.row, marked && styles.marked, lifted && styles.lifted]}
      testID={`library-row-${game.gameId}`}
    >
      <View style={styles.cover}>
        <GameIcon
          gameId={game.gameId}
          style={styles.coverImage}
          fallback={<Text style={styles.coverGlyph}>🎮</Text>}
        />
      </View>
      <View style={styles.text}>
        <Text variant="game" numberOfLines={1} style={styles.title}>
          {game.game.title}
        </Text>
        {line ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {line}
          </Text>
        ) : null}
      </View>
      {trailing}
    </View>
  );
}

/** The grip glyph's box: a 44pt target at the row's right edge. */
export const gripStyle = StyleSheet.create({
  grip: {
    width: 44,
    height: LIBRARY_ROW_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
    marginRight: -tokens.space.sm,
  },
}).grip;

const styles = StyleSheet.create({
  row: {
    height: LIBRARY_ROW_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingHorizontal: tokens.space.lg,
    backgroundColor: tokens.bg.canvas,
    borderBottomWidth: 1,
    borderBottomColor: tokens.border.subtle,
  },
  marked: { backgroundColor: tokens.bg.surface },
  lifted: { backgroundColor: tokens.bg.elevated, borderBottomColor: "transparent" },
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
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: tokens.text.primary },
});
