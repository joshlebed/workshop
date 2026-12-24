import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Button, tokens } from "../../theme";
import { NoteField, type NoteFieldProps } from "./NoteField";

// Keep the result in view on SE. Only reserve a second line when the
// button can wrap (narrower than SE, larger type or the post-and-add label).
export function useScoreActionsClearance(longLabel = false) {
  const { width, fontScale } = useWindowDimensions();
  const wraps = longLabel || width < 375 || fontScale > 1;
  const [belowCaret, onSpaceBelowCaret] = useState(0);
  const row = 44;
  const gap = tokens.space.lg;
  const caretAndMargin = tokens.space.xl;
  const bottomOffset =
    belowCaret + gap + row + caretAndMargin + (wraps ? tokens.space.sm + row : 0);
  return { bottomOffset, onSpaceBelowCaret };
}

interface ScoreActionsProps {
  note: Omit<NoteFieldProps, "onSubmit"> | null;
  label?: string;
  disabled: boolean;
  onSubmit: () => void;
  testID: string;
  /** The warning has its own posting choices. */
  wrongGame: boolean;
}

export function ScoreActions({
  note,
  label = "Post score",
  disabled,
  onSubmit,
  testID,
  wrongGame,
}: ScoreActionsProps) {
  if (!note && wrongGame) return null;
  return (
    <View style={styles.actions}>
      {note ? (
        <View style={styles.note}>
          <NoteField {...note} onSubmit={onSubmit} />
        </View>
      ) : null}
      {wrongGame ? null : (
        <Button
          label={label}
          variant="filled"
          disabled={disabled}
          onPress={onSubmit}
          testID={testID}
          style={styles.submit}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    alignItems: "flex-start",
    gap: tokens.space.sm,
  },
  // Reserve the full placeholder. On narrower surfaces Post wraps to the right below it.
  note: { flexGrow: 1, flexShrink: 1, flexBasis: 204, minWidth: 0 },
  submit: { paddingHorizontal: tokens.space.md, maxWidth: "100%" },
});
