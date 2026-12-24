import { useState } from "react";
import { Keyboard, Modal, Pressable, StyleSheet, View } from "react-native";
import { Button, PixelIcon, Text, tokens } from "../../theme";
import type { SpoilerGate } from "../state/spoilers";

export function SpoilerCheckbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel="Spoiler"
      accessibilityHint="Hide this from friends until they post today’s score or choose to reveal spoilers"
      onPress={() => onChange(!checked)}
      hitSlop={4}
      style={styles.checkbox}
    >
      <View style={[styles.box, checked && styles.checked]}>
        {checked ? <PixelIcon name="check" size={16} color={tokens.text.onAccent} /> : null}
      </View>
      <Text variant="label" style={checked ? styles.link : undefined} tone="secondary">
        Spoiler
      </Text>
    </Pressable>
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
        <Text variant="label" tone="secondary">
          Spoiler
        </Text>
        <Text variant="label" style={styles.link}>
          Show
        </Text>
      </Pressable>
      {warning ? (
        <Modal transparent animationType="fade" onRequestClose={cancel}>
          <View style={styles.backdrop}>
            <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={cancel} />
            <View style={styles.dialog} accessibilityViewIsModal>
              <Text variant="heading" accessibilityRole="header">
                Show all spoilers?
              </Text>
              <Text tone="secondary">
                You haven’t posted today’s {gate.title} score. This will reveal all spoilers for
                this game until tomorrow.
              </Text>
              <View style={styles.actions}>
                <Button variant="ghost" label="Cancel" onPress={cancel} />
                <Button label="Show all" onPress={gate.reveal} />
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  checkbox: { flexDirection: "row", gap: 7, alignItems: "center", minHeight: 44 },
  box: {
    width: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: tokens.bezel,
    borderRadius: tokens.radius.sm,
    borderColor: tokens.text.secondary,
  },
  checked: { backgroundColor: tokens.neon.pink, borderColor: tokens.neon.pink },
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
