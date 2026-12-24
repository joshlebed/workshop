// Manage library (`/games/manage`): My Games as one plain list to reorder and
// remove from. The Games home is read-only; its library row and a hold on a
// card both come here (`?game=<id>` opens at that game's row).
//
// Drag to reorder (the grip, or a hold on the row). On iOS a swipe left shows
// Remove and a long swipe removes at once; a swipe right shows Top and
// Bottom. A tap opens the same actions as a sheet, which is also the only way
// to them on web. Removing is immediate, with an Undo that puts the game back
// in its place with its date added (`useLibraryEdits`).
//
// Search, chips and a sort change what this visit shows, never the player's
// order: reordering is off until the whole list is back in "My order", and
// "Use as my order" is the one way a sort is saved. Rules:
// `lib/manageLibrary.ts`.

import { useQuery } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { MyGame } from "@workshop/shared/games";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Button,
  EmptyState,
  homeLayout,
  PixelIcon,
  Screen,
  Text,
  tokens,
  useScreenLayout,
} from "../../theme";
import { fetchGameCatalog, fetchGameDiscovery, fetchMyGames } from "../api/games";
import { HeaderLink } from "../components/HeaderLink";
import { useLibraryEdits } from "../hooks/useLibraryEdits";
import { catalogNoMatch } from "../lib/catalogSections";
import {
  LIBRARY_VIEW,
  type LibraryViewState,
  libraryChips,
  libraryEdgeMove,
  libraryMove,
  libraryRowLine,
  librarySortOptions,
  libraryView,
  orderSavedMessage,
  sortLibrary,
} from "../lib/manageLibrary";
import { goBack } from "../lib/navigation";
import { pastGamesCount } from "../lib/playedBefore";
import { useGamesRuntime } from "../runtime";
import { useViewDay } from "../state/viewDay";
import { AddMoreGamesCard } from "./games/AddMoreGamesCard";
import { PlayedBeforeRow } from "./games/PlayedBeforeRow";
import { type LibraryAction, LibraryActionsSheet } from "./manage/LibraryActionsSheet";
import { LibraryControls } from "./manage/LibraryControls";
import { LibraryList } from "./manage/LibraryList";
import { LibraryStatusLine } from "./manage/LibraryStatusLine";
import { SortSheet } from "./manage/SortSheet";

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
  const games = useMemo(() => gamesQuery.data?.games ?? [], [gamesQuery.data]);
  // Who plays what, for the "Friends play" chip: the read Find games uses.
  const discoveryQuery = useQuery({
    queryKey: queryKeys.games.discovery(),
    queryFn: () => fetchGameDiscovery(token, { includeOwned: true }),
    enabled: !!token,
  });
  const friendGameIds = useMemo(
    () => new Set(discoveryQuery.data?.games.map((g) => g.game.id)),
    [discoveryQuery.data],
  );
  const [state, setState] = useState<LibraryViewState>(LIBRARY_VIEW);
  const [sortOpen, setSortOpen] = useState(false);
  const chips = useMemo(() => libraryChips(games, friendGameIds), [games, friendGameIds]);
  const view = useMemo(
    () => libraryView(games, state, friendGameIds),
    [games, state, friendGameIds],
  );
  const { reorderable, sort } = view;
  const rowLine = useCallback((game: MyGame) => libraryRowLine(game, sort, today), [sort, today]);

  const edits = useLibraryEdits(reorderable);
  const [target, setTarget] = useState<MyGame | null>(null);
  const targetIndex = target ? games.findIndex((g) => g.gameId === target.gameId) : -1;

  // Find games takes this screen's place, as this one takes its: Back from
  // either goes to wherever the player came from.
  const openFindGames = () => router.replace(routes.addGame as Href);
  const catalogQuery = useQuery({
    queryKey: queryKeys.games.catalog,
    queryFn: () => fetchGameCatalog(token),
    enabled: !!token,
  });
  const playedBeforeRow = (
    <PlayedBeforeRow
      count={pastGamesCount(catalogQuery.data?.playedBefore, new Set(games.map((g) => g.gameId)))}
      onPress={() => router.replace(routes.playedBefore as Href)}
    />
  );
  const onReorder = useCallback(
    ({ fromIndex, toIndex }: { fromIndex: number; toIndex: number }) => {
      const move = libraryMove(games, fromIndex, toIndex);
      if (reorderable && move) edits.move(move);
    },
    [games, edits, reorderable],
  );
  const onMoveToEdge = useCallback(
    (game: MyGame, edge: "top" | "bottom") => {
      const move = libraryEdgeMove(games, game.gameId, edge);
      if (reorderable && move) edits.move(move);
    },
    [games, edits, reorderable],
  );
  const onOpenActions = useCallback((game: MyGame) => {
    Keyboard.dismiss();
    setTarget(game);
  }, []);
  // The whole library in this sort, whatever the search and chip leave out.
  // If the save fails the sorted view comes back, to try again from.
  const saveSortAsOrder = () => {
    const { reversed } = state;
    setState((s) => ({ ...s, sort: "manual", reversed: false }));
    edits.saveOrder(
      sortLibrary(games, sort, reversed).map((g) => g.gameId),
      orderSavedMessage(sort, reversed),
      () => setState((s) => (s.sort === "manual" ? { ...s, sort, reversed } : s)),
    );
  };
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
        <HeaderLink
          icon="search"
          label="Find games"
          onPress={openFindGames}
          testID="manage-library-add"
        />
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
              <Button
                label="Add a game"
                onPress={openFindGames}
                testID="manage-library-empty-add"
              />
            }
          />
          {playedBeforeRow}
        </View>
      ) : (
        <>
          <LibraryControls
            view={state}
            sort={sort}
            chips={chips}
            activeChip={view.chip}
            onQuery={(query) => setState((s) => ({ ...s, query }))}
            onChip={(chip) => setState((s) => ({ ...s, chip }))}
            onOpenSort={() => {
              Keyboard.dismiss();
              setSortOpen(true);
            }}
          />
          <LibraryStatusLine
            view={view}
            reversed={state.reversed}
            total={games.length}
            onUseOrder={saveSortAsOrder}
          />
          {/* The list shrinks above the keyboard while searching. The offset is
              the root layout's top inset, as on Find games. */}
          <KeyboardAvoidingView
            style={styles.body}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            keyboardVerticalOffset={insets.top}
          >
            <LibraryList
              games={view.games}
              reorderable={reorderable}
              rowLine={rowLine}
              viewKey={[sort, state.reversed, view.chip, state.query].join()}
              focusGameId={focusGameId}
              onReorder={onReorder}
              onOpenActions={onOpenActions}
              onRemove={edits.remove}
              onMoveToEdge={onMoveToEdge}
              onRefresh={() => gamesQuery.refetch()}
              bottomInset={insets.bottom}
              header={
                view.games.length === 0 ? (
                  <View style={styles.noMatch}>
                    <EmptyState title={catalogNoMatch(state.query)} />
                  </View>
                ) : null
              }
              footer={
                // The end of the whole library, not of a search or a chip.
                view.narrowed ? null : (
                  <View style={styles.footer}>
                    {playedBeforeRow}
                    <AddMoreGamesCard
                      size="row"
                      rowLabel="Find more games"
                      onPress={openFindGames}
                    />
                  </View>
                )
              }
            />
          </KeyboardAvoidingView>
        </>
      )}

      <LibraryActionsSheet
        game={target}
        reorderable={reorderable}
        isFirst={targetIndex === 0}
        isLast={targetIndex === games.length - 1}
        onAction={onAction}
        onClose={() => setTarget(null)}
      />
      <SortSheet
        visible={sortOpen}
        options={librarySortOptions(games)}
        sort={sort}
        reversed={state.reversed}
        onChoose={(choice) => setState((s) => ({ ...s, ...choice }))}
        onClose={() => setSortOpen(false)}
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
  body: { flex: 1, minHeight: 0, borderTopWidth: 1, borderTopColor: tokens.border.subtle },
  noMatch: { paddingVertical: tokens.space.xl },
  footer: { paddingHorizontal: homeLayout.horizontalInset },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: tokens.space.lg },
});
