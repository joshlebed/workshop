// The optional note under a paste box: one quiet line, no label, no border
// but a hairline underneath. A note is context for friends ("no hints",
// "played together") and never changes the score, so the field stays out of
// the way: an icon and a placeholder until someone types. The count shows
// only near the cap. Rules: `../lib/scoreNotes.ts`; the server's are
// `apps/backend/src/lib/scoreNotes.ts`.

import { StyleSheet, TextInput, View } from "react-native";
import { bodyType, Checkbox, PixelIcon, Text, tokens } from "../../theme";
import { SCORE_NOTE_PLACEHOLDER, scoreNoteCounter } from "../lib/scoreNotes";

interface NoteFieldProps {
  spoiler: boolean;
  onSpoiler: (checked: boolean) => void;
  value: string;
  onChange: (text: string) => void;
  /** Return in the field: the surface's own post / save. */
  onSubmit?: () => void;
  editable?: boolean;
  testID?: string;
}

export function NoteField({
  value,
  spoiler,
  onSpoiler,
  onChange,
  onSubmit,
  editable = true,
  testID,
}: NoteFieldProps) {
  const counter = scoreNoteCounter(value);
  return (
    <View>
      <View style={[styles.row, counter?.over ? styles.rowOver : null]}>
        <PixelIcon name="message" size={16} color={tokens.text.muted} />
        <TextInput
          value={value}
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
            variant="caption"
            tone={counter.over ? "danger" : "muted"}
            testID={testID ? `${testID}-count` : undefined}
          >
            {counter.label}
          </Text>
        ) : null}
      </View>
      {value.trim() ? (
        <Checkbox
          style={{ minHeight: 44, alignSelf: "flex-start" }}
          label="Mark note as spoiler"
          checked={spoiler}
          onChange={onSpoiler}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    borderBottomWidth: 1,
    borderBottomColor: tokens.border.default,
  },
  rowOver: { borderBottomColor: tokens.status.danger },
  input: {
    ...bodyType(),
    flex: 1,
    minWidth: 0,
    paddingVertical: tokens.space.sm,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    // The browser's own focus ring would box a field drawn as a single line.
    outlineStyle: "solid",
    outlineWidth: 0,
  },
});
