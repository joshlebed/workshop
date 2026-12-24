// The day's global best over a board's standings: one number that belongs to
// no one, so it has no rank, avatar or name and never looks like a row.
// Rules and copy live in `lib/globalBest.ts`.

import { Pressable, StyleSheet, View } from "react-native";
import { glow, scoreType, Text, tokens, uiType } from "../../theme";
import type { GlobalBestView } from "../lib/globalBest";
import type { SpoilerGate } from "../state/spoilers";
import { HiddenSpoiler } from "./Spoilers";

export function GlobalBestStrip({
  view,
  gate,
  onOpen,
}: {
  /** Null while the number is loading: the strip holds its height. */
  view: GlobalBestView | null;
  gate: SpoilerGate | undefined;
  onOpen: () => void;
}) {
  return (
    <View style={styles.strip} testID="global-best">
      <View style={styles.text}>
        <Text style={styles.label} testID="global-best-label">
          {view?.label ?? "Global best"}
        </Text>
        <View style={styles.captionLine}>
          <Text
            variant="caption"
            tone={view?.matched ? "success" : "muted"}
            testID="global-best-caption"
          >
            {view?.caption ?? " "}
          </Text>
          {view?.action ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${view.action}. How the global best works`}
              onPress={onOpen}
              hitSlop={14}
              testID="global-best-open"
            >
              {({ pressed }) => (
                <Text variant="caption" style={[styles.action, pressed && styles.pressed]}>
                  {view.action}
                </Text>
              )}
            </Pressable>
          ) : null}
        </View>
      </View>
      {view?.hidden && gate ? <HiddenSpoiler gate={gate} /> : null}
      {view?.value ? (
        <View
          style={[styles.scoreBox, view.matched && styles.scoreBoxMatched]}
          testID="global-best-value"
        >
          <Text style={[styles.score, view.matched && styles.scoreMatched]}>{view.value}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    minHeight: 52,
    paddingBottom: tokens.space.md,
    marginBottom: tokens.space.sm,
    borderBottomWidth: tokens.bezel,
    borderBottomColor: tokens.border.default,
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  label: { ...uiType(8), color: tokens.text.primary },
  captionLine: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: tokens.space.sm,
  },
  action: { color: tokens.neon.pinkTint, textDecorationLine: "underline" },
  pressed: { opacity: 0.6 },
  // The rows' score box, lined up with theirs and lit as the spotlight.
  scoreBox: {
    flexShrink: 0,
    minWidth: 32,
    paddingHorizontal: tokens.space.sm,
    paddingVertical: tokens.space.xs,
    alignItems: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.neon.yellow,
    backgroundColor: tokens.bg.canvas,
  },
  scoreBoxMatched: {
    borderColor: tokens.neon.chartreuse,
    ...glow(tokens.neon.chartreuseGlow, 8),
  },
  score: { ...scoreType(12), color: tokens.neon.yellow },
  scoreMatched: { color: tokens.neon.chartreuse },
});
