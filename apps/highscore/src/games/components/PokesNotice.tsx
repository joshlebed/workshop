// One line at the top of the Games home for players the old rule stopped:
// pokes and challenges no longer need notifications. It informs and nothing
// else; its only control is the close button, which ends it for the account.
// When it shows is `hooks/usePokesNotice.ts`.

import { StyleSheet, View } from "react-native";
import { IconButton, PixelIcon, Text, tokens } from "../../theme";
import { POKES_NOTICE_COPY } from "../lib/pokesNotice";

export function PokesNotice({ onDismiss }: { onDismiss: () => void }) {
  return (
    <View style={styles.notice} testID="pokes-notice" accessibilityRole="summary">
      <PixelIcon name="poke" size={16} color={tokens.neon.yellow} />
      <Text variant="label" style={styles.copy}>
        {POKES_NOTICE_COPY.body}
      </Text>
      <IconButton
        accessibilityLabel={POKES_NOTICE_COPY.dismissLabel}
        onPress={onDismiss}
        testID="pokes-notice-dismiss"
        style={styles.dismiss}
      >
        <PixelIcon name="close" size={16} color={tokens.text.secondary} />
      </IconButton>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    marginHorizontal: tokens.space.lg,
    marginBottom: tokens.space.sm,
    paddingVertical: tokens.space.xs,
    paddingLeft: tokens.space.md,
    paddingRight: tokens.space.xs,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.md,
    backgroundColor: tokens.bg.surface,
  },
  copy: { flex: 1, minWidth: 0, paddingVertical: tokens.space.xs },
  // A full 44pt target at the edge, so the close is easy to hit.
  dismiss: { width: 44, height: 44 },
});
