// Focused bottom sheet for adding any daily game by its web address, opened
// from the Add-game header's "By link" button.
//
// Never reads or sniffs the clipboard — the player pastes or types the link
// themselves. HighScore's `Sheet` owns keyboard avoidance inside a full-screen
// modal, so the input and Add button lift cleanly above the iPhone keyboard
// without squeezing the main catalog list.

import type { Game } from "@workshop/shared/games";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { Button, bodyType, glow, PixelIcon, Sheet, Text, tokens } from "../../../../theme";
import { useAddByUrl } from "./useAddByUrl";

interface AddByUrlSheetProps {
  visible: boolean;
  onRequestClose: () => void;
  onAdded: (game: Game) => void | Promise<void>;
}

export function AddByUrlSheet({ visible, onRequestClose, onAdded }: AddByUrlSheetProps) {
  const [focused, setFocused] = useState(false);
  const add = useAddByUrl(async (game) => {
    onRequestClose();
    await onAdded(game);
  });

  // Clear stale text once the sheet closes so reopening starts fresh.
  useEffect(() => {
    if (!visible) {
      add.setDraft("");
      setFocused(false);
    }
  }, [visible, add.setDraft]);

  return (
    <Sheet visible={visible} onRequestClose={onRequestClose} testID="add-game-link-sheet">
      <View style={styles.header}>
        <Text variant="heading">Add by link</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onRequestClose}
          hitSlop={10}
          style={({ pressed }) => [styles.closeBtn, pressed && styles.closeBtnPressed]}
          testID="add-game-link-sheet-close"
        >
          <PixelIcon name="close" size={16} color={tokens.text.secondary} />
        </Pressable>
      </View>

      <Text variant="caption" tone="muted" style={styles.caption}>
        Paste or type any daily game’s web address.
      </Text>

      <View collapsable={false} style={[styles.inputWrap, focused && styles.inputWrapFocused]}>
        <PixelIcon
          name="link"
          size={16}
          color={focused ? tokens.neon.pink : tokens.text.secondary}
        />
        <TextInput
          testID="add-game-url-input"
          value={add.draft}
          onChangeText={add.setDraft}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="wordle.com or any game's link"
          placeholderTextColor={tokens.text.muted}
          accessibilityLabel="Game link"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          keyboardType="url"
          returnKeyType="go"
          autoFocus
          maxLength={2000}
          onSubmitEditing={() => add.submit()}
          style={styles.input}
        />
        {add.draft ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear link"
            onPress={() => add.setDraft("")}
            hitSlop={8}
            style={styles.clearBtn}
            testID="add-game-url-clear"
          >
            <PixelIcon name="close" size={16} color={tokens.text.secondary} />
          </Pressable>
        ) : null}
      </View>

      <Button
        label="Add game"
        onPress={() => add.submit()}
        disabled={!add.canSubmit}
        loading={add.pending}
        testID="add-game-submit"
      />
    </Sheet>
  );
}

const focusGlow = glow(tokens.neon.pinkGlow, 8);

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  closeBtn: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
  },
  closeBtnPressed: { backgroundColor: tokens.bg.raised },
  caption: { marginTop: -tokens.space.sm },
  inputWrap: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    paddingLeft: tokens.space.md,
    paddingRight: tokens.space.xs,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  inputWrapFocused: {
    borderColor: tokens.neon.pink,
    ...focusGlow,
  },
  input: {
    ...bodyType(),
    flex: 1,
    minWidth: 0,
    paddingVertical: 10,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    outlineStyle: "solid",
    outlineWidth: 0,
  },
  clearBtn: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
});
