// The labelled button at the right of a screen's header that goes to another
// screen: Find games and Manage library name each other here, and Post score
// names Find games.

import type { ComponentProps } from "react";
import { Pressable, StyleSheet } from "react-native";
import { bodyType, PixelIcon, Text, tokens } from "../../theme";

interface HeaderLinkProps {
  icon: ComponentProps<typeof PixelIcon>["name"];
  label: string;
  onPress: () => void;
  testID: string;
}

export function HeaderLink({ icon, label, onPress, testID }: HeaderLinkProps) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.button,
        (pressed || hovered) && styles.pressed,
      ]}
    >
      <PixelIcon name={icon} size={16} color={tokens.neon.pinkTint} />
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.sm,
    marginRight: tokens.space.xs,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  pressed: { backgroundColor: tokens.bg.elevated, borderColor: tokens.neon.pink },
  label: {
    ...bodyType("semibold"),
    fontSize: 14,
    lineHeight: 18,
    color: tokens.neon.pinkTint,
  },
});
