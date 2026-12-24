// Manage library (`/games/manage`): My Games as one plain list to reorder and
// remove from. The Games home is read-only; its library row and a hold on a
// card both come here (`?game=<id>` opens at that game's row).
//
// Drag to reorder (the grip, or a hold on the row). On iOS a swipe left shows
// Remove and a long swipe removes at once; a swipe right shows Top and
// Bottom. A tap opens the same actions as a sheet, which is also the only way
// to them on web. Removing is immediate, with an Undo that puts the game back
// in its place with its date added (`useLibraryEdits`). Rules:
// `lib/manageLibrary.ts`.

import { useQuery } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { MyGame } from "@workshop/shared/games";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Button,
  bodyType,
  EmptyState,
  homeLayout,
  PixelIcon,
  Screen,
  Text,
  tokens,
  useScreenLayout,
} from "../../theme";
import { fetchMyGames } from "../api/games";
import { useLibraryEdits } from "../hooks/useLibraryEdits";
import {
  LIBRARY_HINT_TOUCH,
  LIBRARY_HINT_WEB,
  libraryEdgeMove,
  libraryMove,
} from "../lib/manageLibrary";
import { goBack } from "../lib/navigation";
import { useGamesRuntime } from "../runtime";
import { useViewDay } from "../state/viewDay";
import { AddMoreGamesCard } from "./games/AddMoreGamesCard";
import { type LibraryAction, LibraryActionsSheet } from "./manage/LibraryActionsSheet";
import { LibraryList } from "./manage/LibraryList";

export function ManageLibrary() {
  const { wide } = useScreenLayout();
  const { token, routes } = useGamesRuntime();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { today } = useViewDay();
  const params = useLocalSearchParams<{ game?: string }>();
  const focusGameId = typeof params.game === "string" ? params.game : null;

  // The same cached list as the Games home, so an edit here is already there.
  const gamesQuery = useQuery({
    queryKey: queryKeys.games.mine(today),
    queryFn: () => fetchMyGames(today, token),
    enabled: !!token,
  });
  const games = gamesQuery.data?.games ?? [];
  const edits = useLibraryEdits();
  const [target, setTarget] = useState<MyGame | null>(null);
  const targetIndex = target ? games.findIndex((g) => g.gameId === target.gameId) : -1;

  const openAddGame = () => router.push(routes.addGame as Href);
  const onReorder = useCallback(
    ({ fromIndex, toIndex }: { fromIndex: number; toIndex: number }) => {
      const move = libraryMove(games, fromIndex, toIndex);
      if (move) edits.move(move);
    },
    [games, edits],
  );
  const onMoveToEdge = useCallback(
    (game: MyGame, edge: "top" | "bottom") => {
      const move = libraryEdgeMove(games, game.gameId, edge);
      if (move) edits.move(move);
    },
    [games, edits],
  );
  const onAction = (game: MyGame, action: LibraryAction) => {
    if (action === "open") router.push(routes.game(game.gameId) as Href);
    else if (action === "remove") edits.remove(game);
    else onMoveToEdge(game, action);
  };

  return (
    <Screen wide={wide} style={styles.root} testID="manage-library-screen">
      <View style={styles.headerNav}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => goBack(routes.home)}
          testID="manage-library-back"
          hitSlop={10}
          style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
        >
          <PixelIcon name="chevron-left" size={24} color={tokens.text.primary} />
        </Pressable>
        {/* Beside Back, not centred: the title and the button share the row
            on the narrowest phone. */}
        <Text variant="heading" accessibilityRole="header" numberOfLines={1} style={styles.title}>
          Manage library
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={openAddGame}
          testID="manage-library-add"
          style={({ pressed, hovered }) => [
            styles.linkButton,
            (pressed || hovered) && styles.linkButtonPressed,
          ]}
        >
          <PixelIcon name="plus" size={16} color={tokens.neon.pinkTint} />
          <Text style={styles.linkButtonLabel}>Add game</Text>
        </Pressable>
      </View>

      {gamesQuery.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={tokens.accent.default} />
        </View>
      ) : gamesQuery.isError && !gamesQuery.data ? (
        <View style={styles.center}>
          <EmptyState
            title="Couldn't load your games"
            description={errorMessage(gamesQuery.error)}
            action={
              <Button label="Retry" variant="secondary" onPress={() => gamesQuery.refetch()} />
            }
          />
        </View>
      ) : games.length === 0 ? (
        <View style={styles.center}>
          <EmptyState
            title="No games yet"
            action={
              <Button label="Add a game" onPress={openAddGame} testID="manage-library-empty-add" />
            }
          />
        </View>
      ) : (
        <>
          <Text variant="caption" tone="muted" style={styles.hint} testID="manage-library-hint">
            {Platform.OS === "web" ? LIBRARY_HINT_WEB : LIBRARY_HINT_TOUCH}
          </Text>
          <View style={styles.body}>
            <LibraryList
              games={games}
              focusGameId={focusGameId}
              onReorder={onReorder}
              onOpenActions={setTarget}
              onRemove={edits.remove}
              onMoveToEdge={onMoveToEdge}
              onRefresh={() => gamesQuery.refetch()}
              bottomInset={insets.bottom}
              footer={
                <View style={styles.footer}>
                  <AddMoreGamesCard size="row" onPress={openAddGame} />
                </View>
              }
            />
          </View>
        </>
      )}

      <LibraryActionsSheet
        game={target}
        isFirst={targetIndex === 0}
        isLast={targetIndex === games.length - 1}
        onAction={onAction}
        onClose={() => setTarget(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: tokens.bg.canvas },
  headerNav: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.sm,
    paddingTop: tokens.space.xl,
    paddingBottom: tokens.space.sm,
  },
  navButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.md,
  },
  navButtonPressed: { backgroundColor: tokens.bg.elevated },
  title: { flex: 1, minWidth: 0 },
  linkButton: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.sm,
    marginRight: tokens.space.xs,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  linkButtonPressed: { backgroundColor: tokens.bg.elevated, borderColor: tokens.neon.pink },
  linkButtonLabel: {
    ...bodyType("semibold"),
    fontSize: 14,
    lineHeight: 18,
    color: tokens.neon.pinkTint,
  },
  hint: {
    paddingHorizontal: homeLayout.horizontalInset,
    paddingBottom: tokens.space.sm,
  },
  body: { flex: 1, minHeight: 0, borderTopWidth: 1, borderTopColor: tokens.border.subtle },
  footer: { paddingHorizontal: homeLayout.horizontalInset },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: tokens.space.lg },
});
