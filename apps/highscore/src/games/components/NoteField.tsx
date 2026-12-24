// An inline note beside Post. The whole row, including the icon, focuses the input.
import { useState } from "react";
import { Platform, StyleSheet, TextInput, View } from "react-native";
import { bodyType, Checkbox, PixelIcon, Text, tokens } from "../../theme";
import { SCORE_NOTE_PLACEHOLDER, scoreNoteCounter } from "../lib/scoreNotes";

export interface NoteFieldProps {
  value: string;
  onChange: (text: string) => void;
  /** Hide the note from friends who have not played yet. Offered once there is one. */
  spoiler: boolean;
  onSpoiler: (checked: boolean) => void;
  /** Return in the field: the surface's own post / save. */
  onSubmit?: () => void;
  autoFocus?: boolean;
  testID?: string;
}

export function NoteField({
  value,
  onChange,
  spoiler,
  onSpoiler,
  onSubmit,
  autoFocus = false,
  testID,
}: NoteFieldProps) {
  const [focused, setFocused] = useState(false);
  const counter = scoreNoteCounter(value);
  const tint = counter?.over ? tokens.status.danger : tokens.neon.pinkTint;
  return (
    <View>
      <View pointerEvents="none" style={styles.icon}>
        <PixelIcon name="message" color={tint} />
      </View>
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
        style={[styles.input, (focused || counter?.over) && { borderBottomColor: tint }]}
        testID={testID}
      />
      {value.trim() ? (
        <View style={styles.footer}>
          <Checkbox style={styles.spoiler} label="Spoiler" checked={spoiler} onChange={onSpoiler} />
          {counter ? (
            <Text
              variant="caption"
              tone={counter.over ? "danger" : "muted"}
              accessibilityLiveRegion="polite"
              testID={testID ? `${testID}-count` : undefined}
            >
              {counter.over ? `Too long · ${counter.label}` : counter.label}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { position: "absolute", top: 10, left: 0 },
  input: {
    ...bodyType(),
    minHeight: 44,
    maxHeight: 112,
    paddingLeft: 24 + tokens.space.sm,
    paddingRight: 0,
    paddingTop: 11,
    paddingBottom: 9,
    borderBottomWidth: tokens.bezel,
    borderBottomColor: "transparent",
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    lineHeight: 22,
    textAlignVertical: "top",
    ...(Platform.OS === "web"
      ? ({ outlineStyle: "none", fieldSizing: "content", resize: "none" } as object)
      : {}),
  },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  spoiler: { minHeight: 44 },
});
