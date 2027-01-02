import { useEffect, useRef, useState } from "react";
import { AppState, Image, Linking, StyleSheet, Switch, View } from "react-native";
import { Button, IconButton, PixelIcon, Sheet, Text, tokens, useToast } from "../theme";
import { clearExperiment, clipboard, enable } from "./preferences";

type Step = "intro" | "check" | "guide" | "confirm";

export function ExperimentSheet({
  owner,
  enabled,
  paused,
  visible,
  close,
}: {
  owner: string;
  enabled: boolean;
  paused: boolean;
  visible: boolean;
  close: () => void;
}) {
  const [step, setStep] = useState<Step>("intro");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const waiting = useRef(false);
  const { showToast } = useToast();
  useEffect(() => {
    if (!visible) return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && waiting.current) {
        waiting.current = false;
        setStep("confirm");
      }
    });
    return () => {
      sub.remove();
      waiting.current = false;
    };
  }, [visible]);
  function go(next: Step) {
    setError("");
    setStep(next);
  }
  async function check() {
    if (!clipboard) return;
    setBusy(true);
    try {
      // An explicit, one-off read registers HighScore in Settings on iOS.
      // Do not store, log or preview the contents of the setup copy.
      const result = await clipboard.readChanged(null);
      if (result.text || result.unavailable) go("guide");
      else setError("Copy a short result in another app first, then try again.");
    } catch {
      setError("Couldn’t check this copy. You can still open Settings.");
    } finally {
      setBusy(false);
    }
  }
  async function open() {
    setError("");
    waiting.current = true;
    try {
      await Linking.openSettings();
    } catch {
      waiting.current = false;
      setError("Open Settings → Apps → HighScore, then return here.");
    }
  }
  async function turnOn() {
    setBusy(true);
    try {
      await enable(owner);
      close();
      showToast({ message: "Suggestions on. Copy a new result to try it.", tone: "success" });
    } catch {
      setError("Couldn’t turn on suggestions. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      visible={visible}
      onRequestClose={close}
      onClosed={() => go("intro")}
      testID="experiments"
    >
      <View style={styles.row}>
        <Text style={styles.flex} variant="title">
          {step === "intro" ? "Experimental features" : "Score suggestions"}
        </Text>
        <IconButton accessibilityLabel="Close" onPress={close}>
          <PixelIcon name="close" size={16} />
        </IconButton>
      </View>
      {step === "intro" ? (
        <>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text variant="heading">Score suggestions</Text>
              <Text tone={paused ? "spotlight" : "secondary"} variant="label">
                {enabled ? "On for this iPhone" : paused ? "Paused · Clipboard unavailable" : "Off"}
              </Text>
            </View>
            <Switch
              accessibilityLabel="Score suggestions"
              testID="suggestions-toggle"
              value={enabled}
              trackColor={{ true: tokens.neon.pink }}
              onValueChange={() => (enabled ? clearExperiment() : go("check"))}
            />
          </View>
          <Text>
            Copy a result, then open Games. If you haven’t posted it today, you’ll get a shortcut to
            share it with friends.
          </Text>
          <View style={styles.example}>
            <Text tone="secondary" variant="overline">
              Example
            </Text>
            <Text variant="heading">Post your Fermi score?</Text>
            <Text variant="score">1.73×</Text>
          </View>
          <Text variant="label" tone="secondary">
            Works with results your iPhone can read from My Games. If there’s no shortcut, paste
            your result manually.
          </Text>
          <Text variant="label" tone="secondary">
            HighScore checks new clipboard text on this iPhone, including unrelated text. Only a
            result you choose to post is uploaded. iOS may show a paste banner.
          </Text>
          {enabled ? (
            <>
              <Text variant="label">
                Turning this off stops checks immediately. To revoke access too, choose Ask in
                Settings.
              </Text>
              <Button
                label="Open HighScore Settings"
                variant="secondary"
                onPress={() =>
                  void Linking.openSettings().catch(() =>
                    setError("Open Settings → Apps → HighScore."),
                  )
                }
              />
            </>
          ) : (
            <Button
              label={paused ? "Resume setup" : "Set up suggestions"}
              onPress={() => go("check")}
            />
          )}
        </>
      ) : step === "check" ? (
        <>
          <Text variant="heading">Make HighScore appear in Settings</Text>
          <Text>
            Copy a score in another app. Then check it once here so iOS shows the “Paste from Other
            Apps” setting.
          </Text>
          <Text variant="label" tone="secondary">
            iOS may ask to paste. This check stays on your iPhone and won’t post anything.
          </Text>
          <Button label="Check copied result once" loading={busy} onPress={check} />
          <Button variant="secondary" label="Skip to Settings guide" onPress={() => go("guide")} />
          <Button variant="ghost" label="I already chose Allow" onPress={() => go("confirm")} />
        </>
      ) : step === "guide" ? (
        <>
          <Text>Choose Allow to skip the paste prompt when you open Games.</Text>
          <View style={styles.row}>
            <GuideImage second={false} />
            <GuideImage second />
          </View>
          <Button label="Open HighScore Settings" onPress={open} />
          <Button variant="ghost" label="I can’t find the setting" onPress={() => go("check")} />
        </>
      ) : (
        <>
          <Text variant="heading">Did you choose Allow?</Text>
          <Text>
            HighScore can’t see your iOS setting. Confirm to check new clipboard text when you open
            Games. You still choose what to post.
          </Text>
          <Text tone="secondary">
            Copy a fresh score after setup. You can turn suggestions off here anytime.
          </Text>
          <Button label="Yes, turn on suggestions" onPress={turnOn} loading={busy} />
          <Button label="Show steps again" variant="secondary" onPress={() => go("guide")} />
          <Button label="Keep off" variant="ghost" onPress={close} />
        </>
      )}
      {error ? (
        <Text tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </Sheet>
  );
}

function GuideImage({ second }: { second: boolean }) {
  return (
    <View style={styles.step}>
      <Text variant="label" style={{ minHeight: 40 }}>
        {second ? "2. Choose Allow and come back" : "1. Tap Paste from Other Apps"}
      </Text>
      <View style={styles.crop}>
        <Image
          accessible={false}
          resizeMode="stretch"
          style={{ position: "absolute", width: "100%", height: "201.3%", top: 0, left: 0 }}
          source={
            second
              ? require("../../assets/clipboard/allow.png")
              : require("../../assets/clipboard/highscore.png")
          }
        />
        <View style={[styles.ring, { top: second ? "54%" : "79%" }]} />
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1 },
  example: {
    backgroundColor: tokens.bg.surface,
    padding: 16,
    gap: 10,
    borderLeftWidth: 3,
    borderColor: tokens.accent.default,
  },
  step: { flex: 1, gap: 6, alignSelf: "flex-start" },
  crop: {
    width: "100%",
    aspectRatio: 1 / 1.08,
    overflow: "hidden",
    borderRadius: tokens.radius.md,
  },
  ring: {
    position: "absolute",
    left: "3%",
    width: "94%",
    height: "14%",
    borderWidth: 2,
    borderColor: tokens.neon.pink,
    borderRadius: 6,
  },
});
