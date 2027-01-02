// Where a result is pasted: a sunken field that always looks like one, empty or
// filled, and grows to show the whole result rather than scroll it. Shared by Add score,
// the game board and the return-from-play sheet.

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

interface ResultFieldProps {
  value: string;
  onChangeText: (text: string) => void;
  /** Web: Enter posts (Shift+Enter still inserts a newline). */
  onSubmit?: () => void;
  autoFocus?: boolean;
  onSpaceBelowCaret?: (height: number) => void;
  /** One line until there is a result to show. */
  compact?: boolean;
  testID?: string;
}

const FONT_SIZE = tokens.font.size.md;
const LINE_HEIGHT = Math.round(FONT_SIZE * 1.4);
const CLEAR_SIZE = 36;
const PADDING = tokens.space.md;
/** Three lines when empty unless `compact`; nine, a six-guess grid with its title, before it scrolls. */
const MIN_ROWS = 3;
const MAX_ROWS = 9;
const heightFor = (rows: number) => rows * LINE_HEIGHT + 2 * (PADDING + tokens.bezel);

export function ResultField({
  value,
  onChangeText,
  onSubmit,
  autoFocus = false,
  onSpaceBelowCaret,
  compact = false,
  testID,
}: ResultFieldProps) {
  const minRows = compact ? 1 : MIN_ROWS;
  const input = useRef<TextInputInstance>(null);
  const [focused, setFocused] = useState(false);
  const empty = value.trim().length === 0;
  // Results arrive by paste, so a newline keystroke on web is almost never
  // intentional. RN-Web's TextInput overwrites a custom onKeyDown with its own
  // handler, which only routes Enter to onSubmitEditing on a multiline when
  // blurOnSubmit is set.
  const webProps =
    Platform.OS === "web"
      ? {
          // Where `field-sizing` is missing, the row count sizes the field.
          rows: Math.max(minRows, Math.min(MAX_ROWS, value.split("\n").length)),
          ...(onSubmit ? { blurOnSubmit: true, onSubmitEditing: onSubmit } : {}),
        }
      : {};
  return (
    <View>
      <TextInput
        ref={input}
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          onSpaceBelowCaret?.(0);
        }}
        // The keyboard scrolls to the caret, which can be in the title
        // while editing. Keep the rows below it and the actions in view.
        onSelectionChange={
          Platform.OS === "ios" && onSpaceBelowCaret
            ? ({ nativeEvent }) => {
                if (!input.current?.isFocused()) return;
                const rows = value.split("\n").length;
                const cursorRow = value.slice(0, nativeEvent.selection.end).split("\n").length;
                const visibleRows = Math.min(MAX_ROWS, Math.max(minRows, rows));
                onSpaceBelowCaret(
                  nativeEvent.selection.end > value.length
                    ? 0
                    : Math.max(0, visibleRows - cursorRow) * LINE_HEIGHT,
                );
              }
            : undefined
        }
        placeholder="Paste your result"
        placeholderTextColor={tokens.text.secondary}
        accessibilityLabel="Your result"
        multiline
        autoFocus={autoFocus}
        maxLength={2000}
        style={[
          styles.input,
          { minHeight: heightFor(minRows) },
          // iOS keeps the old height when the text is cleared from here.
          compact && empty ? { maxHeight: heightFor(1) } : null,
          empty ? null : styles.filled,
          focused ? styles.focused : null,
        ]}
        {...webProps}
      />
      {empty ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear your result"
          onPress={() => {
            onChangeText("");
            input.current?.focus();
          }}
          hitSlop={4}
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
  input: {
    // ≥16px: iOS Safari zooms on smaller focused inputs (DESIGN.md).
    ...shareTextType(FONT_SIZE),
    maxHeight: heightFor(MAX_ROWS),
    padding: PADDING,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.bg.surface,
    color: tokens.text.primary,
    textAlignVertical: "top",
    ...(Platform.OS === "web"
      ? ({ outlineStyle: "none", fieldSizing: "content", resize: "none" } as object)
      : {}),
  },
  // Lines wrap short of the clear button.
  filled: { paddingRight: CLEAR_SIZE + tokens.space.sm },
  focused: { borderColor: tokens.neon.pink },
  clear: {
    position: "absolute",
    top: tokens.bezel + 2,
    right: tokens.bezel + 2,
    width: CLEAR_SIZE,
    height: CLEAR_SIZE,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
  },
  clearPressed: { backgroundColor: tokens.bg.elevated },
});
