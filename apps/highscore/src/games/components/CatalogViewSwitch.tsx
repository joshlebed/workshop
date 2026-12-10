// The Add-game screen's two views as one segmented switch: "Friends play"
// (games your friends play, with who) and "All games" (the official catalog,
// platform-wide counts). Replaced a "Friends only" checkbox, which read as a
// setting rather than a choice between two lists.

import { haptics } from "@workshop/ui";
import { Pressable, StyleSheet, View } from "react-native";
import { bodyType, PixelIcon, type PixelIconName, Text, tokens } from "../../theme";

interface CatalogViewSwitchProps {
  /** true = "Friends play", false = "All games". */
  friendsOnly: boolean;
  onChange: (friendsOnly: boolean) => void;
}

const OPTIONS: { friendsOnly: boolean; label: string; icon: PixelIconName; testID: string }[] = [
  { friendsOnly: true, label: "Friends play", icon: "users", testID: "add-game-view-friends" },
  { friendsOnly: false, label: "All games", icon: "gamepad", testID: "add-game-view-all" },
];

export function CatalogViewSwitch({ friendsOnly, onChange }: CatalogViewSwitchProps) {
  return (
    <View accessibilityRole="tablist" style={styles.track} testID="add-game-view-switch">
      {OPTIONS.map((o) => {
        const selected = o.friendsOnly === friendsOnly;
        return (
          <Pressable
            key={o.testID}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            // RNW drops `accessibilityState` (root CLAUDE.md); `aria-selected` reaches the DOM.
            aria-selected={selected}
            accessibilityLabel={o.label}
            testID={o.testID}
            onPress={() => {
              if (selected) return;
              haptics.selection();
              onChange(o.friendsOnly);
            }}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
              styles.segment,
              selected ? styles.selected : (pressed || hovered) && styles.hover,
            ]}
          >
            <PixelIcon
              name={o.icon}
              size={16}
              color={selected ? tokens.neon.pinkTint : tokens.text.secondary}
            />
            <Text style={[styles.label, selected ? styles.labelSelected : null]} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: "row",
    padding: 2,
    gap: 2,
    borderRadius: tokens.radius.md,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  segment: {
    flex: 1,
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: tokens.space.sm,
    paddingHorizontal: tokens.space.sm,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: "transparent",
  },
  selected: { backgroundColor: tokens.accent.muted, borderColor: tokens.neon.pink },
  hover: { backgroundColor: tokens.bg.elevated },
  label: {
    ...bodyType("semibold"),
    fontSize: 15,
    lineHeight: 20,
    color: tokens.text.secondary,
  },
  labelSelected: { color: tokens.text.primary },
});
