// The one place a player opts in to or out of the anonymous daily global best.
// Opens only from a tap (the board's strip, Profile), never on its own.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { GlobalBestSettings, UpdateGlobalBestRequest } from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { saveGlobalBestSettings } from "../../api/globalBest";
import { Button, Sheet, Text, tokens, useToast } from "../../theme";
import { GLOBAL_BEST_TITLE, globalBestTerms } from "../lib/globalBest";

interface GlobalBestSheetProps {
  visible: boolean;
  onClose: () => void;
  token: string | null;
  sharing: boolean;
  /** The viewer's posted score on screen that does not count yet. */
  score?: { gameId: string; periodKey: string } | undefined;
}

export function GlobalBestSheet({ visible, ...choice }: GlobalBestSheetProps) {
  return (
    <Sheet visible={visible} onRequestClose={choice.onClose} testID="global-best-sheet">
      <Choice {...choice} />
    </Sheet>
  );
}

function Choice({ onClose, token, ...current }: Omit<GlobalBestSheetProps, "visible">) {
  // As it was on opening: saving must not swap the question for its answer
  // while the sheet slides away. The sheet unmounts this once it is closed.
  const [{ sharing, score }] = useState(current);
  const client = useQueryClient();
  const { showToast } = useToast();
  const save = useMutation({
    mutationFn: (body: UpdateGlobalBestRequest) => saveGlobalBestSettings(token, body),
    onSuccess: (settings) => {
      haptics.medium();
      client.setQueryData<GlobalBestSettings>(queryKeys.users.globalBest, settings);
      // Every cached board carries the choice and may show a different best.
      void client.invalidateQueries({ queryKey: ["games", "leaderboard"] });
      onClose();
      showToast({
        message: settings.sharing ? "Your scores count now" : "Your scores no longer count",
        tone: "success",
      });
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't save that. Try again."), tone: "danger" });
    },
  });
  const busy = save.isPending;
  const join = () => save.mutate({ sharing: true, ...(score ? { score } : {}) });

  return (
    <View style={styles.content}>
      <Text variant="heading" accessibilityRole="header">
        {sharing ? GLOBAL_BEST_TITLE.on : GLOBAL_BEST_TITLE.off}
      </Text>
      {globalBestTerms(sharing, score ? "score" : "future").map((line) => (
        <Text key={line} tone="secondary">
          {line}
        </Text>
      ))}
      {sharing ? (
        <>
          {score ? (
            <Button
              label="Count this score too"
              onPress={join}
              disabled={busy}
              testID="global-best-count-score"
            />
          ) : null}
          <Button
            label="Stop counting my scores"
            variant="secondary"
            onPress={() => save.mutate({ sharing: false })}
            disabled={busy}
            testID="global-best-leave"
          />
          <Button label="Done" variant="ghost" onPress={onClose} testID="global-best-done" />
        </>
      ) : (
        <>
          <Button
            label="Count my scores"
            onPress={join}
            loading={busy}
            disabled={busy}
            testID="global-best-join"
          />
          <Button label="Not now" variant="ghost" onPress={onClose} testID="global-best-not-now" />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ content: { gap: tokens.space.md } });
