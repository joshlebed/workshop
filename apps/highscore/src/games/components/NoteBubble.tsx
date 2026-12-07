// A player's note on their score, drawn as a speech bubble hung from the
// player: the same shape on the board, the home leaderboard and the note
// sheet's preview, so a note reads as "what they said" rather than as more
// share text. Bubble = raised surface + the standard 2px bezel; the tail is a
// small rotated square that shares the bezel. Pink only when it is a control
// (the "Add a note" invitation) — a note itself is never pink.

import { Pressable, StyleSheet, View } from "react-native";
import { bodyType, PixelIcon, Text, tokens } from "../../theme";

const TAIL = 8;
const TAIL_SMALL = 6;

interface NoteBubbleProps {
  note: string;
  /** One line, smaller: the home leaderboard row. */
  compact?: boolean;
  /** Tap to edit (the viewer's own note). */
  onPress?: () => void;
  /** Dim the text: the sheet preview before anything is typed. */
  placeholder?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

export function NoteBubble({
  note,
  compact = false,
  onPress,
  placeholder = false,
  accessibilityLabel,
  testID,
}: NoteBubbleProps) {
  const tail = compact ? TAIL_SMALL : TAIL;
  const body = (pressed: boolean) => (
    <>
      <View
        style={[
          styles.tail,
          {
            width: tail,
            height: tail,
            top: -tail / 2 - 1,
            left: compact ? 8 : 12,
          },
          pressed && styles.pressedFill,
        ]}
      />
      <Text
        style={[compact ? styles.textCompact : styles.text, placeholder && styles.textPlaceholder]}
        numberOfLines={compact ? 1 : undefined}
        testID={testID ? `${testID}-text` : undefined}
      >
        {note}
      </Text>
    </>
  );
  const frame = [
    styles.bubble,
    compact ? styles.bubbleCompact : null,
    { marginTop: tail / 2 + (compact ? 2 : 4) },
  ];
  if (!onPress) {
    return (
      <View style={frame} accessibilityLabel={accessibilityLabel} testID={testID}>
        {body(false)}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="Edit your note"
      onPress={onPress}
      hitSlop={6}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        ...frame,
        (pressed || hovered) && styles.pressedFill,
      ]}
      testID={testID}
    >
      {({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) =>
        body(pressed || Boolean(hovered))
      }
    </Pressable>
  );
}

/** The viewer's own row with no note yet: a dashed, empty bubble that invites one. */
export function AddNoteBubble({ onPress, testID }: { onPress: () => void; testID?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add a note to your score"
      onPress={onPress}
      hitSlop={6}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.addBubble,
        (pressed || hovered) && styles.addBubblePressed,
      ]}
      testID={testID}
    >
      <PixelIcon name="plus" size={16} color={tokens.neon.pinkTint} />
      <Text style={styles.addText}>Add a note</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bubble: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    backgroundColor: tokens.bg.elevated,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  bubbleCompact: { paddingHorizontal: 8, paddingVertical: 2 },
  // A square turned 45°, bezel on its two upper sides, laid over the bubble's
  // top edge so the bubble's fill hides the rest.
  tail: {
    position: "absolute",
    backgroundColor: tokens.bg.elevated,
    borderTopWidth: tokens.bezel,
    borderLeftWidth: tokens.bezel,
    borderColor: tokens.border.default,
    transform: [{ rotate: "45deg" }],
  },
  pressedFill: { backgroundColor: tokens.bg.raised },
  text: {
    ...bodyType("medium"),
    fontSize: tokens.font.size.sm,
    lineHeight: 18,
    color: tokens.text.primary,
  },
  textCompact: {
    ...bodyType("medium"),
    fontSize: tokens.font.size.xs,
    lineHeight: 16,
    color: tokens.text.primary,
  },
  textPlaceholder: { color: tokens.text.secondary },
  addBubble: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: tokens.space.sm,
    paddingLeft: 6,
    paddingRight: 10,
    paddingVertical: 3,
    borderWidth: tokens.bezel,
    borderStyle: "dashed",
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
  },
  addBubblePressed: { backgroundColor: tokens.bg.raised },
  addText: {
    ...bodyType("semibold"),
    fontSize: tokens.font.size.sm,
    lineHeight: 18,
    color: tokens.neon.pinkTint,
  },
});
