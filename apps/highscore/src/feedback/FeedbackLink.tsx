// The Feedback link on HighScore's main screens: one quiet line ("Send
// feedback") at the very end of the screen's scrolling content, after the
// last card or row. One tap opens the Feedback sheet with the keyboard up.
//
// It is part of the content, never floating over it: the floating pill it
// replaced sat over the left edge of the home cards and covered scores
// (feedback 47ddd427, Dec 2026). Being in the flow, it also never rides up
// over a paste box and needs no scroll padding or toast inset.

import { Pressable, StyleSheet } from "react-native";
import { useAuth } from "../hooks/useAuth";
import type { FeedbackScreenContext } from "../lib/feedback";
import { PixelIcon, Text, tokens } from "../theme";
import { useOpenFeedback } from "./FeedbackProvider";

export interface FeedbackLinkProps {
  /** What the screen knows about itself (the game and day on a board). */
  context?: FeedbackScreenContext;
}

export function FeedbackLink({ context }: FeedbackLinkProps) {
  const { token } = useAuth();
  const openFeedback = useOpenFeedback();
  if (!token) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => openFeedback(context)}
      hitSlop={8}
      testID="feedback-link"
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.link,
        (pressed || hovered) && styles.linkActive,
      ]}
    >
      <PixelIcon name="message" size={16} color={tokens.text.muted} />
      <Text variant="caption" tone="muted">
        Send feedback
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    marginTop: tokens.space.lg,
    paddingVertical: tokens.space.sm,
    paddingHorizontal: tokens.space.md,
    opacity: 0.7,
  },
  linkActive: { opacity: 1 },
});
