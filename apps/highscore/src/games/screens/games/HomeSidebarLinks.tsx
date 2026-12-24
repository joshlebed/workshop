// Find games and Manage library at the end of the wide home's sidebar, in the
// same shape as the day list's "All dates" above them.

import type { ComponentProps } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { PixelIcon, Text, tokens } from "../../../theme";

export function HomeSidebarLinks({
  onFindGames,
  onManageLibrary,
}: {
  onFindGames: () => void;
  onManageLibrary: () => void;
}) {
  return (
    <View style={styles.links}>
      <SidebarLink
        icon="search"
        label="Find games"
        onPress={onFindGames}
        testID="games-sidebar-find"
      />
      <SidebarLink
        icon="sliders"
        label="Manage library"
        onPress={onManageLibrary}
        testID="games-sidebar-manage"
      />
    </View>
  );
}

function SidebarLink({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: ComponentProps<typeof PixelIcon>["name"];
  label: string;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.link,
        (pressed || hovered) && styles.linkHover,
      ]}
    >
      <PixelIcon name={icon} size={16} color={tokens.neon.pink} />
      <Text variant="label" tone="link">
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  links: {
    marginTop: tokens.space.md,
    paddingTop: tokens.space.md,
    borderTopWidth: 1,
    borderTopColor: tokens.border.subtle,
  },
  link: {
    minHeight: 44,
    flexDirection: "row",
    gap: tokens.space.sm,
    paddingHorizontal: tokens.space.md,
    alignItems: "center",
    borderRadius: tokens.radius.sm,
  },
  linkHover: { backgroundColor: tokens.bg.elevated },
});
