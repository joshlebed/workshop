// The pinned "add by link" footer on the Add-game screen: a plain input + Add.
//
// It never looks at the clipboard. It used to offer a "You copied a link ·
// Add it" suggestion whenever the pasteboard held any URL, so one tap added a
// link that wasn't a game (a Slack message link; feedback 39fd86af). A game
// link is pasted or typed into the box by hand.

import type { Game } from "@workshop/shared/games";
import { TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Text, tokens } from "../../../../theme";
import { footerStyles, INPUT_PLACEHOLDER } from "./footerStyles";
import { useAddByUrl } from "./useAddByUrl";

export function AddByUrlFooter({ onAdded }: { onAdded: (game: Game) => void | Promise<void> }) {
  const insets = useSafeAreaInsets();
  const add = useAddByUrl(onAdded);

  return (
    <View
      style={[footerStyles.footer, { paddingBottom: Math.max(insets.bottom, tokens.space.md) }]}
      testID="add-game-url-footer"
    >
      <Text variant="caption" tone="muted" style={footerStyles.label}>
        Or add by link
      </Text>
      <View style={footerStyles.row}>
        <TextInput
          testID="add-game-url-input"
          value={add.draft}
          onChangeText={add.setDraft}
          placeholder={INPUT_PLACEHOLDER}
          placeholderTextColor={tokens.text.secondary}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          maxLength={2000}
          onSubmitEditing={() => add.submit()}
          style={[footerStyles.urlBox, footerStyles.input]}
        />
        <Button
          label="Add"
          onPress={() => add.submit()}
          disabled={!add.canSubmit}
          loading={add.pending}
          testID="add-game-submit"
        />
      </View>
    </View>
  );
}
