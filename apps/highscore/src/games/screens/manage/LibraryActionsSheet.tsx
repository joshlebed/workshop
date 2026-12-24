// The actions for one game in Manage library, opened by a tap on its row.
// Every action first closes the sheet and runs from `onClosed`, so a toast or
// a navigation never lands on a closing Modal.

import type { MyGame } from "@workshop/shared/games";
import { useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { bodyType, PixelIcon, Sheet, Text, tokens } from "../../../theme";

export type LibraryAction = "top" | "bottom" | "open" | "remove";

export function LibraryActionsSheet({
  game,
  reorderable,
  isFirst,
  isLast,
  onAction,
  onClose,
}: {
  /** Null = closed. */
  game: MyGame | null;
  /** False while the list is sorted or narrowed: no Move rows. */
  reorderable: boolean;
  isFirst: boolean;
  isLast: boolean;
  onAction: (game: MyGame, action: LibraryAction) => void;
  onClose: () => void;
}) {
  // The sheet keeps drawing its last game while it slides away.
  const shown = useRef<MyGame | null>(null);
  if (game) shown.current = game;
  const chosen = useRef<LibraryAction | null>(null);
  const current = game ?? shown.current;

  const choose = (action: LibraryAction) => {
    chosen.current = action;
    onClose();
  };

  return (
    <Sheet
      visible={!!game}
      onRequestClose={onClose}
      onClosed={() => {
        const action = chosen.current;
        chosen.current = null;
        if (action && shown.current) onAction(shown.current, action);
      }}
      testID="library-actions-sheet"
    >
      {current ? (
        <View style={styles.content}>
          <Text variant="game" accessibilityRole="header" numberOfLines={2} style={styles.title}>
            {current.game.title}
          </Text>
          {reorderable ? (
            <>
              <ActionRow
                icon="chevron-up"
                label="Move to top"
                disabled={isFirst}
                onPress={() => choose("top")}
                testID="library-action-top"
              />
              <ActionRow
                icon="chevron-down"
                label="Move to bottom"
                disabled={isLast}
                onPress={() => choose("bottom")}
                testID="library-action-bottom"
              />
            </>
          ) : null}
          <ActionRow
            icon="trophy"
            label="Open board"
            onPress={() => choose("open")}
            testID="library-action-open"
          />
          <ActionRow
            icon="trash"
            label="Remove from My Games"
            danger
            onPress={() => choose("remove")}
            testID="library-action-remove"
          />
        </View>
      ) : null}
    </Sheet>
  );
}

function ActionRow({
  icon,
  label,
  danger,
  disabled,
  onPress,
  testID,
}: {
  icon: "chevron-up" | "chevron-down" | "trophy" | "trash";
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID: string;
}) {
  const color = danger ? tokens.status.danger : tokens.text.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed, hovered }) => [
        styles.row,
        (pressed || hovered) && styles.rowPressed,
        disabled && styles.rowDisabled,
      ]}
      testID={testID}
    >
      <PixelIcon name={icon} size={24} color={danger ? color : tokens.text.secondary} />
      <Text style={[styles.label, { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { gap: tokens.space.xs },
  title: { marginBottom: tokens.space.sm },
  row: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingHorizontal: tokens.space.sm,
    marginHorizontal: -tokens.space.sm,
    borderRadius: tokens.radius.sm,
  },
  rowPressed: { backgroundColor: tokens.bg.elevated },
  rowDisabled: { opacity: 0.35 },
  label: { ...bodyType("medium"), fontSize: 16, lineHeight: 22 },
});
