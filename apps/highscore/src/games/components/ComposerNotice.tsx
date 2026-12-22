import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { PixelIcon, tokens } from "../../theme";

/** Something to know before posting: an amber mark beside plain text, not another box. */
export function ComposerNotice({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <View style={styles.root} testID={testID} accessibilityRole="alert">
      <PixelIcon name="square-alert" size={16} color={tokens.status.warning} />
      <View style={styles.body}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flexDirection: "row", alignItems: "flex-start", gap: tokens.space.sm },
  body: { flex: 1, minWidth: 0, gap: tokens.space.sm },
});
