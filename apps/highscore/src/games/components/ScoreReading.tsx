// What a post will record, as the number itself: top right of every score
// composer, level with the game or player it belongs to. The states that need
// words (no score, a warning, the picker) are `ScoreCheckPanel`'s.

import { formatScoreValue } from "@workshop/shared/games";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { scoreType, Text, tokens } from "../../theme";
import { SCORE_COPY } from "../lib/scoreCheck";
import type { ScoreCheck } from "../lib/useScoreCheck";

export function ScoreReading({ check, testID }: { check: ScoreCheck; testID: string }) {
  const { view } = check;
  if (!check.available) return null;
  if (view.kind === "checking") {
    return (
      <View
        style={styles.root}
        accessibilityRole="progressbar"
        accessibilityLabel={SCORE_COPY.checking}
        testID={`${testID}-checking`}
      >
        <ActivityIndicator size="small" color={tokens.text.muted} />
      </View>
    );
  }
  // A tapped candidate is what counts from then on, so it is what shows.
  const picked = check.pickerOpen ? check.pick : null;
  const feature =
    picked?.kind === "feature" ? check.candidates.find((c) => c.id === picked.featureId) : null;
  const shown = feature
    ? formatScoreValue(feature.value, view.kind === "score" ? view.unit : null)
    : view.kind === "score" && picked?.kind !== "no_result"
      ? formatScoreValue(view.value, view.unit)
      : null;
  if (shown === null) return null;
  return (
    <View style={styles.root}>
      <Text
        style={[styles.value, shown.length > 5 && styles.valueLong]}
        accessibilityLabel={!feature && view.kind === "score" ? view.copy : `Score: ${shown}`}
        testID={`${testID}-read`}
      >
        {shown}
      </Text>
      {check.pickerOpen ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={check.openPicker}
          hitSlop={{ top: 8, bottom: 16, left: 16, right: 16 }}
          testID={`${testID}-not-right`}
        >
          <Text variant="caption" style={styles.link}>
            {SCORE_COPY.notRight}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flexShrink: 0, alignItems: "flex-end", justifyContent: "center", gap: 2 },
  value: { ...scoreType(20), lineHeight: 26, color: tokens.text.primary },
  valueLong: { ...scoreType(14), lineHeight: 22 },
  link: { color: tokens.neon.pinkTint, textDecorationLine: "underline" },
});
