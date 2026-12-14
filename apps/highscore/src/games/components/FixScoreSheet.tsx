import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, Sheet, shareTextType, Text, tokens } from "../../theme";
import { useScoreWrite } from "../hooks/useScoreWrite";
import { useScoreCheck } from "../lib/useScoreCheck";
import { ScoreCheckPanel } from "./ScoreCheckPanel";

/** The viewer's own posted score, as "Fix score" needs it. */
export interface FixScoreTarget {
  gameId: string;
  gameTitle: string;
  periodKey: string;
  scoreRaw: string;
}

/**
 * "Fix score" on the poster's own row: pick which candidate in the posted
 * text is the score, or "I didn't finish". The text and the day stay as
 * posted. The pick fixes this score at once; when it can also teach the game,
 * that happens after the sheet has closed.
 */
export function FixScoreSheet({
  target,
  today,
  onClose,
}: {
  target: FixScoreTarget | null;
  today: string;
  onClose: () => void;
}) {
  const submitScore = useScoreWrite();
  // Keeps the content rendered through the exit animation.
  const [snapshot, setSnapshot] = useState<FixScoreTarget | null>(target);
  useEffect(() => {
    if (target) setSnapshot(target);
  }, [target]);

  const check = useScoreCheck({
    gameId: target ? target.gameId : null,
    text: target?.scoreRaw ?? "",
    periodKey: target?.periodKey ?? today,
    entry: "fix",
    today,
    fixing: true,
  });

  const canSave = !!check.pick && !check.mismatch;
  return (
    <Sheet
      visible={!!target}
      onRequestClose={onClose}
      onClosed={() => setSnapshot(null)}
      testID="fix-score-sheet"
    >
      {snapshot ? (
        <>
          <View style={styles.header}>
            <Text variant="heading" numberOfLines={1}>
              Fix your {snapshot.gameTitle} score
            </Text>
            <Text variant="caption" tone="muted">
              Your result stays as you posted it. Pick what counts as the score.
            </Text>
          </View>
          <View style={styles.rawBox}>
            <Text style={styles.raw} testID="fix-score-raw">
              {snapshot.scoreRaw}
            </Text>
          </View>
          <ScoreCheckPanel check={check} testID="fix-score-check" />
          <View style={styles.actions}>
            <Button label="Cancel" variant="ghost" onPress={onClose} />
            <Button
              label="Save"
              onPress={() => {
                if (
                  target &&
                  canSave &&
                  submitScore({
                    kind: "fix",
                    gameId: target.gameId,
                    title: target.gameTitle,
                    periodKey: target.periodKey,
                    scoreRaw: target.scoreRaw,
                    extras: check.extras(),
                  })
                )
                  onClose();
              }}
              disabled={!canSave}
              testID="fix-score-save"
            />
          </View>
        </>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  header: { gap: 2 },
  rawBox: {
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.sm,
    backgroundColor: tokens.bg.surface,
    maxHeight: 180,
    overflow: "hidden",
  },
  raw: {
    color: tokens.text.primary,
    ...shareTextType(tokens.font.size.sm),
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: tokens.space.md,
  },
});
