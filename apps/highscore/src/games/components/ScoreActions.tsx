import { useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Button, tokens } from "../../theme";
import { NoteField, type NoteFieldProps } from "./NoteField";
import type { useDraftInvites } from "./ScoreInvites";

/** The icon and the whole of "Add a note for friends" on one line. */
const NOTE_MIN_WIDTH = 204;

// Leave the invite action above the keyboard when pasting today's score.
// On narrower screens Post can also wrap onto its own row.
export function useScoreActionsClearance(longLabel = false, showInvites = true) {
  const { width, fontScale } = useWindowDimensions();
  const wraps = longLabel || width < 375 || fontScale > 1;
  const [belowCaret, onSpaceBelowCaret] = useState(0);
  const row = 44;
  const gap = tokens.space.lg;
  const caretAndMargin = tokens.space.xl;
  const bottomOffset =
    belowCaret +
    gap +
    row +
    (showInvites ? row : 0) +
    caretAndMargin +
    (wraps ? tokens.space.sm + row : 0);
  return { bottomOffset, onSpaceBelowCaret };
}

interface ScoreActionsProps {
  note: Omit<NoteFieldProps, "onSubmit"> | null;
  editing?: boolean;
  addsGame?: boolean;
  invites?: ReturnType<typeof useDraftInvites>;
  disabled: boolean;
  onSubmit: () => void;
  testID: string;
  /** The warning has its own posting choices. */
  wrongGame: boolean;
}

export function ScoreActions({
  note,
  invites,
  editing,
  addsGame,
  disabled,
  onSubmit,
  testID,
  wrongGame,
}: ScoreActionsProps) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const [rowWidth, setRowWidth] = useState(0);
  const [submitWidth, setSubmitWidth] = useState(0);
  if (!note && wrongGame) return null;
  const label = addsGame
    ? invites?.inviteeIds
      ? "Post, add game & invite"
      : "Post score and add game"
    : invites?.inviteeIds
      ? "Post & invite"
      : "Post score";
  // Measured, because iOS squeezes the note into three lines instead of wrapping the row.
  // Until then, guess from the label. Stacking never changes the button's own width.
  const stacked =
    rowWidth && submitWidth
      ? rowWidth - tokens.space.sm - submitWidth < NOTE_MIN_WIDTH * fontScale
      : !!addsGame && windowWidth < 560;
  return (
    <View>
      <View
        style={[styles.actions, stacked && styles.stacked]}
        onLayout={({ nativeEvent }) => setRowWidth(nativeEvent.layout.width)}
      >
        {note ? (
          <View style={stacked ? styles.noteRow : styles.note}>
            <NoteField {...note} onSubmit={onSubmit} />
          </View>
        ) : null}
        {wrongGame ? null : (
          <View
            style={styles.submitBox}
            onLayout={({ nativeEvent }) => setSubmitWidth(nativeEvent.layout.width)}
          >
            <Button
              label={editing ? "Save" : label}
              variant="filled"
              disabled={disabled}
              onPress={onSubmit}
              testID={testID}
              style={styles.submit}
            />
          </View>
        )}
      </View>
      {!wrongGame && invites?.control}
    </View>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "flex-start",
    gap: tokens.space.sm,
  },
  stacked: { flexDirection: "column", alignItems: "flex-end" },
  note: { flex: 1, minWidth: 0 },
  noteRow: { alignSelf: "stretch" },
  submitBox: { flexShrink: 0, maxWidth: "100%" },
  submit: { paddingHorizontal: tokens.space.md },
});
