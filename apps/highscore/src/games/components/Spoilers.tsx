import { useState } from "react";
import { Keyboard, Modal, Pressable, StyleSheet, View } from "react-native";
import { Button, PixelIcon, Text, tokens } from "../../theme";
import type { SpoilerGate } from "../state/spoilers";

export function SpoilerTag() {
  return (
    <View style={styles.tag}>
      <PixelIcon name="eye-off" size={16} color={tokens.text.secondary} />
      <Text variant="caption" tone="secondary">
        Spoiler
      </Text>
    </View>
  );
}

// Render a replacement, never the answer under a blur or in an accessible label.
export function HiddenSpoiler({ gate }: { gate: SpoilerGate }) {
  const [warning, setWarning] = useState(false);
  const cancel = () => setWarning(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Show spoilers for ${gate.title} today`}
        accessibilityHint="Asks before revealing all spoilers for this game"
        hitSlop={{ top: 8, bottom: 8 }}
        onPress={() => {
          Keyboard.dismiss();
          setWarning(true);
        }}
        style={({ pressed }) => [styles.hidden, pressed && styles.pressed]}
      >
        <PixelIcon name="eye-off" size={16} color={tokens.text.secondary} />
        <Text variant="label" style={styles.link}>
          Show spoilers
        </Text>
      </Pressable>
      {warning ? (
        <Modal transparent animationType="fade" onRequestClose={cancel}>
          <View style={styles.backdrop}>
            <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={cancel} />
            <View style={styles.dialog} accessibilityViewIsModal>
              <Text variant="heading" accessibilityRole="header">
                Show today’s {gate.title} spoilers?
              </Text>
              <Text tone="secondary">
                You haven’t posted your score yet. This will reveal all tagged notes and replies for
                today’s {gate.title}.
              </Text>
              <View style={styles.actions}>
                <Button variant="secondary" label="Cancel" onPress={cancel} />
                <Button variant="secondary" label="Show all" onPress={gate.reveal} />
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  tag: { flexDirection: "row", alignItems: "center", gap: 4 },
  link: { color: tokens.neon.pinkTint },
  hidden: {
    flexDirection: "row",
    minHeight: 30,
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    backgroundColor: tokens.bg.raised,
    borderRadius: tokens.radius.sm,
    alignSelf: "flex-start",
    marginTop: 4,
  },
  pressed: { opacity: 0.75 },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  dialog: {
    width: "100%",
    maxWidth: 360,
    padding: 20,
    gap: 12,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.elevated,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 4,
    flexWrap: "wrap",
  },
});
