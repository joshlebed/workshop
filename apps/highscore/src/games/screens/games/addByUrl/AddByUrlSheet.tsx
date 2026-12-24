// "Add by link": the sheet behind the Add-game header's "By link" button, for
// a player who looks for a button before typing. The search box takes a link
// too (`linkQuery`); this is the same add, found another way.
//
// The text is only ever what the player typed or pasted here: nothing reads
// or sniffs the clipboard (apps/highscore/CLAUDE.md → "Add-game add by link").
// `Sheet` owns keyboard avoidance, so the field and Add sit above the iPhone
// keyboard without squeezing the list behind.

import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { Button, bodyType, glow, PixelIcon, Sheet, Text, tokens } from "../../../../theme";
import { isListdleLink, LISTDLE_PAGE_HELP, LISTDLE_PAGE_TITLE } from "../../../lib/listdle";

interface AddByUrlSheetProps {
  visible: boolean;
  /** The add request for this link is out. */
  adding: boolean;
  onRequestClose: () => void;
  /** Sends the trimmed link; the screen closes the sheet once it is added. */
  onSubmit: (url: string) => void;
}

export function AddByUrlSheet({ visible, adding, onRequestClose, onSubmit }: AddByUrlSheetProps) {
  return (
    <Sheet visible={visible} onRequestClose={onRequestClose} testID="add-game-link-sheet">
      {/* Mounted per open, so the draft starts empty and the field re-focuses. */}
      {visible ? (
        <LinkForm adding={adding} onRequestClose={onRequestClose} onSubmit={onSubmit} />
      ) : null}
    </Sheet>
  );
}

function LinkForm({ adding, onRequestClose, onSubmit }: Omit<AddByUrlSheetProps, "visible">) {
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const url = draft.trim();
  const listdlePage = isListdleLink(url);
  const submit = () => {
    if (url && !listdlePage && !adding) onSubmit(url);
  };

  return (
    <>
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

      {/* collapsable={false}: a focus-only glow must not change the native
          parent (iOS 26 then opened and shut the keyboard). */}
      <View collapsable={false} style={[styles.inputWrap, focused && styles.inputWrapFocused]}>
        <PixelIcon
          name="link"
          size={16}
          color={focused ? tokens.neon.pink : tokens.text.secondary}
        />
        <TextInput
          testID="add-game-url-input"
          value={draft}
          onChangeText={setDraft}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="The game's link"
          placeholderTextColor={tokens.text.muted}
          accessibilityLabel="Game link"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          keyboardType="url"
          returnKeyType="go"
          autoFocus
          maxLength={2000}
          editable={!adding}
          onSubmitEditing={submit}
          style={styles.input}
        />
        {draft ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear link"
            onPress={() => setDraft("")}
            hitSlop={8}
            style={styles.clearBtn}
            testID="add-game-url-clear"
          >
            <PixelIcon name="close" size={16} color={tokens.text.secondary} />
          </Pressable>
        ) : null}
      </View>

      {listdlePage ? (
        <Text
          variant="label"
          tone="secondary"
          accessibilityLiveRegion="polite"
          testID="add-game-url-listdle"
        >
          {LISTDLE_PAGE_TITLE}. {LISTDLE_PAGE_HELP}
        </Text>
      ) : null}

      <Button
        label="Add game"
        onPress={submit}
        disabled={!url || listdlePage || adding}
        loading={adding}
        testID="add-game-submit"
      />
    </>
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
