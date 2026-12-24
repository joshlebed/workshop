// Where to look when the Add-game list runs out: Listdle, a public directory of
// daily games. It is only a way out to a website: opening it adds nothing, so
// the line under it says how a game found there gets into HighScore. The URL is
// fixed. Never put the player's search in it, or anything else about them.

import { openExternalUrl } from "@workshop/ui";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { bodyType, PixelIcon, Text, tokens } from "../../../theme";
import { LISTDLE_URL } from "../../lib/listdle";

// React Native Web renders a real anchor when given href (as GameBoard's Play
// does); `noreferrer` keeps our address out of the request.
const openListdle =
  Platform.OS === "web"
    ? { href: LISTDLE_URL, hrefAttrs: { target: "_blank", rel: "noopener noreferrer" } }
    : { onPress: () => openExternalUrl(LISTDLE_URL) };

export function ListdleLink() {
  return (
    <View style={styles.root} testID="add-game-listdle">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Find more games on Listdle, opens listdle.com"
        {...openListdle}
        testID="add-game-listdle-link"
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          styles.link,
          (pressed || hovered) && styles.linkHover,
        ]}
      >
        <Text style={styles.label}>Find more games on Listdle</Text>
        <PixelIcon name="external-link" size={16} color={tokens.neon.pinkTint} />
      </Pressable>
      <Text variant="caption" tone="muted" style={styles.how}>
        To add one here, paste the game’s own link in the search box.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: "center", paddingTop: tokens.space.lg },
  link: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    paddingHorizontal: tokens.space.md,
    borderRadius: tokens.radius.sm,
  },
  linkHover: { backgroundColor: tokens.bg.surface },
  label: {
    ...bodyType("semibold"),
    fontSize: 15,
    lineHeight: 20,
    color: tokens.neon.pinkTint,
    textDecorationLine: "underline",
  },
  how: { textAlign: "center" },
});
