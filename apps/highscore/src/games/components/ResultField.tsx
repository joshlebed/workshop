// Where a result is pasted. Empty, it is a box asking for a paste. Once a
// result lands it stops looking like a form: the frame goes and the text sits
// on the page the way it will on the board, still editable in place. Typing by
// hand keeps the frame until the field is left, so it never collapses under
// the first keystroke. One TextInput throughout, so focus and the keyboard
// survive the change. Shared by Add score, the game board and the
// return-from-play sheet.

import { useRef, useState } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import { PixelIcon, shareTextType, tokens } from "../../theme";
import { isPastedChange } from "../lib/scorePicker";

interface ResultFieldProps {
  value: string;
  onChangeText: (text: string) => void;
  /** Web: Enter posts (Shift+Enter still inserts a newline). */
  onSubmit?: () => void;
  autoFocus?: boolean;
  /** Keep the frame while the text has no result in it yet (a bare link). */
  framed?: boolean;
  testID?: string;
}

const FONT_SIZE = tokens.font.size.md;
const MAX_ROWS = 9;

export function ResultField({
  value,
  onChangeText,
  onSubmit,
  autoFocus = false,
  framed = false,
  testID,
}: ResultFieldProps) {
  const input = useRef<TextInputInstance>(null);
  const [focused, setFocused] = useState(false);
  const [typing, setTyping] = useState(false);
  const empty = value.trim().length === 0;
  const boxed = empty || typing || framed;
  // Results arrive by paste, so a newline keystroke on web is almost never
  // intentional. RN-Web's TextInput overwrites a custom onKeyDown with its own
  // handler, which only routes Enter to onSubmitEditing on a multiline when
  // blurOnSubmit is set.
  const webProps =
    Platform.OS === "web"
      ? {
          // Where `field-sizing` is missing, the row count sizes the field.
          rows: boxed ? 3 : Math.min(MAX_ROWS, value.split("\n").length),
          ...(onSubmit ? { blurOnSubmit: true, onSubmitEditing: onSubmit } : {}),
        }
      : {};
  return (
    <View style={styles.row}>
      <TextInput
        ref={input}
        testID={testID}
        value={value}
        onChangeText={(next) => {
          if (isPastedChange(value, next)) setTyping(false);
          else if (empty) setTyping(true);
          onChangeText(next);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setTyping(false);
        }}
        placeholder="Paste your result"
        placeholderTextColor={tokens.text.secondary}
        accessibilityLabel="Your result"
        multiline
        autoFocus={autoFocus}
        maxLength={2000}
        style={[
          styles.input,
          boxed ? styles.boxed : styles.settled,
          boxed && focused ? styles.focused : null,
        ]}
        {...webProps}
      />
      {boxed ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear the pasted result"
          onPress={() => {
            onChangeText("");
            input.current?.focus();
          }}
          hitSlop={6}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
            styles.clear,
            (pressed || hovered) && styles.clearPressed,
          ]}
          testID={testID ? `${testID}-clear` : undefined}
        >
          <PixelIcon name="close" size={16} color={tokens.text.secondary} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: tokens.space.sm },
  input: {
    // ≥16px: iOS Safari zooms on smaller focused inputs (DESIGN.md).
    ...shareTextType(FONT_SIZE),
    flex: 1,
    minWidth: 0,
    borderWidth: tokens.bezel,
    borderRadius: tokens.radius.sm,
    color: tokens.text.primary,
    textAlignVertical: "top",
    ...(Platform.OS === "web"
      ? ({ outlineStyle: "none", fieldSizing: "content", resize: "none" } as object)
      : {}),
  },
  boxed: {
    minHeight: 96,
    maxHeight: 220,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.md,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.elevated,
  },
  focused: { borderColor: tokens.neon.pink },
  // The text lines up with the header above and the note below.
  settled: {
    maxHeight: MAX_ROWS * Math.round(FONT_SIZE * 1.4),
    paddingHorizontal: 0,
    paddingVertical: 0,
    marginLeft: -tokens.bezel,
    borderColor: "transparent",
    backgroundColor: "transparent",
  },
  clear: {
    width: 32,
    height: 32,
    marginTop: -tokens.space.xs,
    marginRight: -tokens.space.sm,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
  },
  clearPressed: { backgroundColor: tokens.bg.elevated },
});
