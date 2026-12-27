// A player's note on their score, drawn as a speech bubble hung from the
// player: the same shape on the board and the home leaderboard, so a note
// reads as "what they said" rather than as more share text. Bubble = raised surface + the standard 2px bezel; the tail is a
// small rotated square that shares the bezel. The viewer's own note is
// tappable and opens the score editor, where the note field lives.

import { Pressable, StyleSheet, View } from "react-native";
import { bodyType, Text, tokens } from "../../theme";

import { SpoilerTag } from "./Spoilers";

const TAIL = 8;
const TAIL_SMALL = 6;

interface NoteBubbleProps {
  note: string;
  tagged?: boolean;
  /** One line, smaller: the home leaderboard row. */
  compact?: boolean;
  /** The viewer's own note: tap to edit the score (and its note). */
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityHint?: string;
  accessibilityLabel?: string;
  testID?: string;
}

export function NoteBubble({
  note,
  tagged,
  compact = false,
  onPress,
  onLongPress,
  accessibilityHint,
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
      {tagged ? <SpoilerTag /> : null}
      <Text
        style={compact ? styles.textCompact : styles.text}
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
      accessibilityHint={accessibilityHint ?? "Edit your score and note"}
      onLongPress={onLongPress}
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
});
