import { useState } from "react";
import { Platform, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Wordmark } from "../../src/components/Wordmark";
import { useAuth } from "../../src/hooks/useAuth";
import { Button, bodyType, Text, tokens } from "../../src/theme";

export default function DisplayName() {
  const insets = useSafeAreaInsets();
  const { setDisplayName, impersonation, stopImpersonating } = useAuth();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = value.trim();
  const canSubmit = trimmed.length >= 1 && trimmed.length <= 40 && !busy;

  async function handleSave() {
    if (!canSubmit) return;
    try {
      setBusy(true);
      setError(null);
      await setDisplayName(trimmed);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save your name. Try again.");
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      keyboardVerticalOffset={insets.top}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.root} keyboardShouldPersistTaps="handled">
        <View style={styles.form}>
          <View style={styles.brandBlock}>
            <Wordmark />
          </View>
          <Text variant="label" tone="secondary" style={styles.label}>
            Display name
          </Text>
          <TextInput
            testID="display-name-input"
            value={value}
            onChangeText={setValue}
            accessibilityLabel="Display name"
            autoFocus
            autoComplete="name"
            maxLength={40}
            style={styles.input}
            onSubmitEditing={handleSave}
            returnKeyType="done"
          />
          <Button
            testID="display-name-save"
            label="Continue"
            size="lg"
            disabled={!canSubmit}
            loading={busy}
            onPress={handleSave}
          />
          {error ? (
            <Text tone="danger" style={styles.error}>
              {error}
            </Text>
          ) : null}
          {impersonation ? (
            // An admin impersonating an account with no name lands here too (the
            // server locks the target until it has one). Leave without naming it.
            <Button
              testID="display-name-stop-impersonating"
              label="Stop impersonating"
              variant="ghost"
              disabled={busy}
              onPress={() => {
                setBusy(true);
                setError(null);
                stopImpersonating().catch((e: unknown) => {
                  setError(e instanceof Error ? e.message : "Couldn't stop impersonating");
                  setBusy(false);
                });
              }}
            />
          ) : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flexGrow: 1,
    backgroundColor: tokens.bg.canvas,
    paddingHorizontal: tokens.space.xl,
    paddingVertical: tokens.space.xxl,
    justifyContent: "center",
    gap: tokens.space.xxl,
  },
  form: {
    gap: tokens.space.md,
    maxWidth: 420,
    width: "100%",
    alignSelf: "center",
  },
  brandBlock: { gap: tokens.space.sm, marginBottom: tokens.space.md },
  label: { letterSpacing: -0.1, fontSize: tokens.font.size.sm },
  input: {
    ...bodyType(),
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.lg,
    paddingVertical: 14,
    color: tokens.text.primary,
    fontSize: tokens.font.size.lg,
    backgroundColor: tokens.bg.elevated,
  },
  error: { textAlign: "center", marginTop: tokens.space.xs },
});
