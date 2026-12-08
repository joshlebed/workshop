// Pokes v2: the sheet a sender without push sees before a poke or challenge
// goes out ("Pokes go both ways"). Presentational: `usePokeSender` decides
// when it shows and runs the answer from `onClosed`, after the Modal is gone,
// so the iOS dialog or Settings never opens over a closing sheet.

import { StyleSheet, View } from "react-native";
import { Button, Sheet, Text, tokens } from "../../theme";
import { pushForPokesCopy } from "../lib/nudges";

export interface PushForPokesSheetProps {
  visible: boolean;
  /** `denied`: iOS already said no, so the button opens Settings. */
  permission: "denied" | "undetermined";
  onAct: () => void;
  onNotNow: () => void;
  onClosed: () => void;
}

export function PushForPokesSheet({
  visible,
  permission,
  onAct,
  onNotNow,
  onClosed,
}: PushForPokesSheetProps) {
  const copy = pushForPokesCopy(permission);
  return (
    <Sheet
      visible={visible}
      onRequestClose={onNotNow}
      onClosed={onClosed}
      testID="push-for-pokes-sheet"
    >
      <View style={styles.content}>
        <Text variant="heading" accessibilityRole="header" testID="push-for-pokes-message">
          {copy.message}
        </Text>
        <Button label={copy.action} size="lg" onPress={onAct} testID="push-for-pokes-act" />
        <Button
          label="Not now"
          variant="ghost"
          onPress={onNotNow}
          testID="push-for-pokes-not-now"
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: tokens.space.md },
});
