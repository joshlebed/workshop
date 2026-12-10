// The Feedback button on HighScore's main screens: a small outlined pill
// floating bottom-left, the corner opposite the Games home's pink "+", in the
// same place on every screen that has it (home, a game board, friends, the
// admin dashboard). One
// tap opens the Feedback sheet with the keyboard up.
//
// It stays out of the way of typing: hidden while the keyboard is open, so it
// never rides up over a paste box.

import { useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { actionBarBottomPadding } from "../games/lib/actionBar";
import { useAuth } from "../hooks/useAuth";
import type { FeedbackScreenContext } from "../lib/feedback";
import { bodyType, homeLayout, PixelIcon, Text, tokens, useToast } from "../theme";
import { useOpenFeedback } from "./FeedbackProvider";

/** The pill's height; a neighbour centres on it with `lift`. */
export const FEEDBACK_BUTTON_HEIGHT = 36;
const HEIGHT = FEEDBACK_BUTTON_HEIGHT;

/**
 * Tail room a scroll view under the button needs so its last row can scroll
 * clear of it.
 */
export function feedbackButtonInset(insetBottom: number, lift = 0): number {
  return HEIGHT + lift + tokens.space.md + actionBarBottomPadding(insetBottom, tokens.space.md);
}

function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () =>
      setOpen(true),
    );
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () =>
      setOpen(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return open;
}

export interface FeedbackButtonProps {
  /** What the screen knows about itself (the game and day on a board). */
  context?: FeedbackScreenContext;
  /** Extra px above the bottom edge, to line up with a neighbour such as the home "+". */
  lift?: number;
}

export function FeedbackButton({ context, lift = 0 }: FeedbackButtonProps) {
  const { token } = useAuth();
  const insets = useSafeAreaInsets();
  const openFeedback = useOpenFeedback();
  const keyboardOpen = useKeyboardOpen();
  const { registerBottomInset } = useToast();
  const visible = Boolean(token) && !keyboardOpen;
  const bottom = actionBarBottomPadding(insets.bottom, tokens.space.md) + lift;

  // Toasts sit above the button instead of on top of it.
  useEffect(() => {
    if (!visible) return;
    return registerBottomInset(bottom + HEIGHT + tokens.space.sm);
  }, [visible, bottom, registerBottomInset]);

  if (!visible) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Send feedback"
      onPress={() => openFeedback(context)}
      hitSlop={6}
      testID="feedback-button"
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.pill,
        { bottom },
        (pressed || hovered) && styles.pillActive,
      ]}
    >
      <PixelIcon name="message" size={16} color={tokens.neon.pinkTint} />
      <Text style={styles.label}>Feedback</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    position: "absolute",
    left: homeLayout.horizontalInset,
    height: HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.md,
    borderWidth: tokens.bezel,
    borderColor: tokens.accent.default,
    borderRadius: tokens.radius.sm,
    // Opaque: the button floats over scrolling content.
    backgroundColor: tokens.bg.surface,
  },
  pillActive: { backgroundColor: tokens.bg.raised },
  label: { ...bodyType("semibold"), fontSize: 13, lineHeight: 16, color: tokens.neon.pinkTint },
});
