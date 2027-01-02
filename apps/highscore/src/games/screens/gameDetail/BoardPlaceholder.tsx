// What the game page shows when it has no board to show: still loading, a
// failed read, or no such game.

import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Button, EmptyState, Screen, tokens } from "../../../theme";
import { type GamePreview, gamePreviewKey } from "../../api/gameDetail";
import { goBack } from "../../lib/navigation";
import { useGamesRuntime } from "../../runtime";
import { BoardHeaderPreview } from "./BoardHeader";
import type { useBoardData } from "./useBoardData";

export function BoardPlaceholder({
  gameId,
  data: { phase, myGames, detail },
}: {
  gameId: string | undefined;
  data: ReturnType<typeof useBoardData>;
}) {
  const { routes } = useGamesRuntime();
  const queryClient = useQueryClient();
  if (!gameId) {
    return (
      <Screen style={styles.center}>
        <EmptyState title="Game not found" />
      </Screen>
    );
  }
  if (phase === "loading") {
    // Draw the header at once from what the tapped row knew (the inbox seeds
    // `gamePreviewKey`), so the screen changes on the tap and the board fills
    // in after.
    const preview = queryClient.getQueryData<GamePreview>(gamePreviewKey(gameId));
    const spinner = <ActivityIndicator color={tokens.accent.default} />;
    return preview ? (
      <Screen testID="game-board-loading">
        <BoardHeaderPreview gameId={gameId} title={preview.title} />
        <View style={styles.center}>{spinner}</View>
      </Screen>
    ) : (
      <Screen style={styles.center}>{spinner}</Screen>
    );
  }
  if (phase === "games-error" || phase === "detail-error") {
    const [error, retry] =
      phase === "games-error" ? [myGames.error, myGames.refetch] : [detail.error, detail.retry];
    return (
      <Screen style={styles.center}>
        <EmptyState
          title="Couldn't load game"
          description={errorMessage(error)}
          action={<Button label="Retry" variant="secondary" onPress={() => retry()} />}
        />
      </Screen>
    );
  }
  return (
    <Screen style={styles.center}>
      <EmptyState
        title="Game not found"
        action={
          <Button label="Back to Games" variant="secondary" onPress={() => goBack(routes.home)} />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: tokens.space.xl,
  },
});
