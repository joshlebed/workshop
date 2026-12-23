// The optional note, written where it will be read: the same speech bubble,
// hung from the result, that friends see on the board (`NoteBubble`). Pink
// until it is used, because pink is what you can tap; it never stands between
// the player and Post. The count shows only near the cap. Rules:
// `../lib/scoreNotes.ts`; the server's are `apps/backend/src/lib/scoreNotes.ts`.

import { useState } from "react";
import { Platform, StyleSheet, TextInput, View } from "react-native";
import { bodyType, Text, tokens } from "../../theme";
import { SCORE_NOTE_PLACEHOLDER, scoreNoteCounter } from "../lib/scoreNotes";
import { NoteTail } from "./NoteBubble";

/**
 * The empty note, the gap over it and the result field's edge. The keyboard has to clear this too: right
 * after a paste the caret is still in the result, and the note and the button
 * are what comes next. It also covers the count that appears under a long note.
 */
export const NOTE_CLEARANCE = tokens.space.xl + tokens.space.md + 48;

interface NoteFieldProps {
  value: string;
  onChange: (text: string) => void;
  /** Return in the field: the surface's own post / save. */
  onSubmit?: () => void;
  autoFocus?: boolean;
  testID?: string;
}

export function NoteField({
  value,
  onChange,
  onSubmit,
  autoFocus = false,
  testID,
}: NoteFieldProps) {
  const [focused, setFocused] = useState(false);
  const counter = scoreNoteCounter(value);
  const frame = counter?.over ? styles.over : focused ? styles.focused : null;
  return (
    // No glow on focus: right above Post, two lit frames would compete.
    <View style={[styles.bubble, frame]}>
      <NoteTail style={[styles.tail, frame]} />
      <TextInput
        value={value}
        // A note is one line that wraps: a pasted line break becomes a space.
        onChangeText={(text) => onChange(text.replace(/\s*[\r\n]+\s*/g, " "))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={SCORE_NOTE_PLACEHOLDER}
        placeholderTextColor={focused ? tokens.text.secondary : tokens.neon.pinkTint}
        accessibilityLabel="Note for friends (optional)"
        multiline
        autoFocus={autoFocus}
        // UTF-16 units: room past the cap so the count, not a silent stop,
        // says it is too long.
        maxLength={120}
        returnKeyType={onSubmit ? "send" : "done"}
        // Return never adds a line. RN-Web only knows the older prop.
        {...(Platform.OS === "web"
          ? { blurOnSubmit: true, rows: 1 }
          : { submitBehavior: "blurAndSubmit" as const })}
        {...(onSubmit ? { onSubmitEditing: onSubmit } : {})}
        style={styles.input}
        testID={testID}
      />
      {counter ? (
        <Text
          variant="caption"
          tone={counter.over ? "danger" : "muted"}
          style={styles.counter}
          accessibilityLiveRegion="polite"
          testID={testID ? `${testID}-count` : undefined}
        >
          {counter.over ? `Too long · ${counter.label}` : counter.label}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    marginTop: tokens.space.xs,
    backgroundColor: tokens.bg.elevated,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
  },
  focused: { borderColor: tokens.neon.pink },
  over: { borderColor: tokens.status.danger },
  tail: { left: 12 },
  input: {
    ...bodyType(),
    // The bubble itself is the target: the input fills it.
    minHeight: 44,
    maxHeight: 112,
    paddingHorizontal: tokens.space.md,
    paddingTop: 11,
    paddingBottom: 11,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    lineHeight: 22,
    textAlignVertical: "top",
    ...(Platform.OS === "web"
      ? ({ outlineStyle: "none", fieldSizing: "content", resize: "none" } as object)
      : {}),
  },
  counter: {
    alignSelf: "flex-end",
    paddingHorizontal: tokens.space.md,
    paddingBottom: tokens.space.sm,
  },
});
