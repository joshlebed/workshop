// All three composers use the same labelled field. Keep the label visible
// while typing and leave the counter hidden until the note nears the limit.
import { useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { bodyType, PixelIcon, Text, tokens } from "../../theme";
import { SCORE_NOTE_PLACEHOLDER, scoreNoteCounter } from "../lib/scoreNotes";

interface NoteFieldProps {
  value: string;
  onChange: (text: string) => void;
  /** Return in the field: the surface's own post / save. */
  onSubmit?: () => void;
  editable?: boolean;
  testID?: string;
}

export function NoteField({ value, onChange, onSubmit, editable = true, testID }: NoteFieldProps) {
  const [focused, setFocused] = useState(false);
  const counter = scoreNoteCounter(value);
  return (
    <View style={styles.field}>
      <View style={styles.label}>
        <PixelIcon name="message" size={16} color={tokens.text.secondary} />
        <Text variant="label">Add a note</Text>
        <Text variant="caption" tone="muted">
          Optional
        </Text>
      </View>
      <View style={[styles.row, focused && styles.focused, counter?.over && styles.rowOver]}>
        <TextInput
          value={value}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChangeText={onChange}
          placeholder={SCORE_NOTE_PLACEHOLDER}
          placeholderTextColor={tokens.text.muted}
          accessibilityLabel="Note on your score (optional)"
          editable={editable}
          // UTF-16 units: room past the cap so the count, not a silent stop,
          // says it is too long.
          maxLength={120}
          returnKeyType="done"
          {...(onSubmit ? { onSubmitEditing: onSubmit } : {})}
          style={styles.input}
          testID={testID}
        />
        {counter ? (
          <Text
            style={styles.count}
            variant="caption"
            tone={counter.over ? "danger" : "muted"}
            testID={testID ? `${testID}-count` : undefined}
          >
            {counter.label}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: tokens.space.xs },
  label: { flexDirection: "row", gap: tokens.space.sm, alignItems: "center" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.bg.elevated,
  },
  focused: { borderColor: tokens.accent.default },
  rowOver: { borderColor: tokens.status.danger },
  count: { paddingRight: tokens.space.md },
  input: {
    ...bodyType(),
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.sm,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    // The wrapper draws focus around the input and counter together.
    outlineStyle: "solid",
    outlineWidth: 0,
  },
});
