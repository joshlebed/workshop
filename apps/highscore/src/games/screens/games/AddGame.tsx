// Add a game — a full screen (like Paste score), reached from the home
// action bar's "Add game" and the empty state. Top to bottom:
//
//   - a two-way switch (`CatalogViewSwitch`):
//       "Friends play" — only games your friends play, each saying how many
//         and which friends; backed by `GET /v1/games/discovery?includeOwned=1`.
//       "All games" — the official catalog (operator-reviewed, see
//         docs/catalog-ops-runbook.md): every listed game with a
//         platform-wide player count and no names.
//     The default is "Friends play", except a v2 viewer with no friends.
//   - a search box (name or site) and, when the view has more than one game
//     type, a row of type chips that narrow the list to one type;
//   - one sectioned list (`GameCatalogList`, grouped by game type via
//     `lib/catalogSections`; games you can still add first in each type).
//
// Both views add in place: tap Add, the row's button turns into a lit check,
// keep browsing. Tapping a row opens the game. The footer keeps the bootstrap
// path — paste any game's URL (spec §3.3: known dailies collapse onto their
// catalog row, unknown URLs get a link-preview title + favicon) — which adds
// and returns home. That footer is `addByUrl/AddByUrlFooter.tsx`; it steps
// aside while the search box has the keyboard on a phone, so the results keep
// the room.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { fetchFriends } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type { GameCategory } from "@workshop/shared/gameRegistry";
import type { Game } from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { type Href, useRouter } from "expo-router";
import { useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePullRefresh } from "../../../hooks/usePullRefresh";
import { usePokesV2 } from "../../../lib/pokesV2";
import {
  Button,
  Chip,
  EmptyState,
  homeLayout,
  PixelIcon,
  Screen,
  Text,
  tokens,
  useToast,
} from "../../../theme";
import { addGame, fetchGameCatalog, fetchGameDiscovery } from "../../api/games";
import { CatalogViewSwitch } from "../../components/CatalogViewSwitch";
import { SearchField } from "../../components/SearchField";
import {
  type CatalogRow,
  catalogNoMatch,
  catalogRows,
  filterCatalogSections,
  friendsFeedRows,
  groupCatalogRows,
} from "../../lib/catalogSections";
import { addGameFriendsOnly } from "../../lib/gameDetail";
import { goBack } from "../../lib/navigation";
import { useGamesRuntime } from "../../runtime";
import { useToday } from "../../state/viewDay";
import { AddByUrlFooter } from "./addByUrl/AddByUrlFooter";
import { GameCatalogList } from "./GameCatalogList";

export function AddGame() {
  const { token, routes } = useGamesRuntime();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const livePoll = useLivePollingInterval();
  const insets = useSafeAreaInsets();
  const todayKey = useToday();

  const pokesV2 = usePokesV2();
  // Default on; a v2 viewer with no friends lands on the catalog (their
  // friends view would be empty). Their own toggle wins once used.
  const [friendsOnlyChoice, setFriendsOnly] = useState<boolean | null>(null);
  // Per-row add state so each row shows its own spinner / "✓ Added" pill.
  const [addingIds, setAddingIds] = useState<string[]>([]);
  const [addedIds, setAddedIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<GameCategory | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  // The chip row scrolls sideways; a chosen chip is scrolled into view so it
  // never sits half off the edge.
  const chipsRef = useRef<ScrollViewInstance>(null);
  const chipX = useRef(new Map<GameCategory, number>());
  const pickCategory = (next: GameCategory | null) => {
    setCategory(next);
    const x = next ? (chipX.current.get(next) ?? 0) : 0;
    chipsRef.current?.scrollTo({ x: Math.max(0, x - homeLayout.horizontalInset), animated: true });
  };

  const friendsQuery = useQuery({
    queryKey: queryKeys.friends.all,
    queryFn: () => fetchFriends(token),
    enabled: !!token && (friendsOnlyChoice !== false || pokesV2),
  });
  const friendsOnly = addGameFriendsOnly({
    choice: friendsOnlyChoice,
    pokesV2,
    friendCount: friendsQuery.data ? friendsQuery.data.friends.length : null,
  });
  const onFriends = friendsOnly;
  const discoveryQuery = useQuery({
    queryKey: queryKeys.games.discovery(),
    queryFn: () => fetchGameDiscovery(token, { includeOwned: true }),
    enabled: !!token && onFriends,
    refetchInterval: livePoll,
  });
  const catalogQuery = useQuery({
    queryKey: queryKeys.games.catalog,
    queryFn: () => fetchGameCatalog(token),
    enabled: !!token && !onFriends,
    refetchInterval: livePoll,
  });
  const activeQuery = onFriends ? discoveryQuery : catalogQuery;
  const pull = usePullRefresh(() => activeQuery.refetch());

  const allSections = useMemo(
    () =>
      groupCatalogRows(
        onFriends
          ? friendsFeedRows(discoveryQuery.data?.games ?? [])
          : catalogRows(catalogQuery.data?.games ?? []),
        addedIds,
      ),
    [onFriends, discoveryQuery.data, catalogQuery.data, addedIds],
  );
  // Chips list the types the search leaves; a chosen type that is gone
  // (another view, a narrower search) quietly means every type.
  const searched = useMemo(
    () => filterCatalogSections(allSections, { query, category: null }),
    [allSections, query],
  );
  const activeCategory =
    category && searched.some((s) => s.category === category) ? category : null;
  const sections = useMemo(
    () => filterCatalogSections(searched, { query: "", category: activeCategory }),
    [searched, activeCategory],
  );

  const invalidateGameLists = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.games.mine(todayKey) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.games.discovery() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.games.catalog }),
    ]);

  // One-tap add of a row: stays on this screen, flips the row in place.
  const addRowMutation = useMutation({
    mutationFn: (game: Pick<Game, "id" | "url">) => addGame(game.url, token),
    onMutate: (game) => {
      setAddingIds((ids) => [...ids, game.id]);
    },
    onSuccess: async (_data, game) => {
      haptics.medium();
      setAddedIds((ids) => (ids.includes(game.id) ? ids : [...ids, game.id]));
      await invalidateGameLists();
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't add that game."), tone: "danger" });
    },
    onSettled: (_data, _e, game) => {
      setAddingIds((ids) => ids.filter((id) => id !== game.id));
    },
  });

  // URL add (footer): the game lands on the home list, so go there.
  const onUrlAdded = async (game: Game) => {
    await invalidateGameLists();
    showToast({ message: `Added ${game.title}`, tone: "success" });
    goBack(routes.home);
  };

  const friends = friendsQuery.data?.friends ?? [];

  const empty = activeQuery.isPending ? (
    <ActivityIndicator color={tokens.accent.default} />
  ) : allSections.length > 0 ? (
    // Games exist; the search found none of them.
    <EmptyState
      title={catalogNoMatch(query)}
      description={
        onFriends
          ? "None of your friends play it yet. Look in every game, or add it by its link below."
          : "Check the spelling, or add it by its link below."
      }
      action={
        onFriends ? (
          <Button
            label="Search all games"
            variant="secondary"
            onPress={() => setFriendsOnly(false)}
            testID="add-game-search-all"
          />
        ) : undefined
      }
    />
  ) : activeQuery.isError ? (
    <EmptyState
      title={onFriends ? "Couldn't load your friends' games" : "Couldn't load the catalog"}
      description={errorMessage(activeQuery.error)}
      action={<Button label="Retry" variant="secondary" onPress={() => activeQuery.refetch()} />}
    />
  ) : onFriends && !friendsQuery.isPending && friends.length === 0 ? (
    <EmptyState
      title="See what your friends play"
      description="Add a friend and their games show up here, grouped by type."
      action={
        <Button
          label="Add friends"
          onPress={() => router.push(routes.friends as Href)}
          testID="add-game-go-friends"
        />
      }
    />
  ) : onFriends ? (
    <EmptyState
      title="No games yet"
      description="Your friends haven't added any games. Browse the catalog to find one."
      action={
        <Button label="Show all games" variant="secondary" onPress={() => setFriendsOnly(false)} />
      }
    />
  ) : (
    <EmptyState title="The catalog is empty" description="Paste a game's URL below to add one." />
  );

  return (
    // The URL footer is pinned to the bottom, so without keyboard avoidance
    // the iOS keyboard slides up over it and the input you just tapped is
    // hidden. keyboard-controller measures this view in *parent* coordinates
    // (onLayout, not measureInWindow) and the root layout's top-edge
    // SafeAreaView shifts every screen down by `insets.top`, so without the
    // offset the padding is short by exactly that much (verified on iOS 26:
    // 246pt applied vs a 309pt keyboard).
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={insets.top}
    >
      <Screen style={styles.root} testID="add-game-screen">
        <View style={styles.headerNav}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => goBack(routes.home)}
            testID="add-game-back"
            hitSlop={10}
            style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
          >
            <PixelIcon name="chevron-left" size={24} color={tokens.text.primary} />
          </Pressable>
          <Text variant="title">Add game</Text>
          <View style={styles.navButton} />
        </View>

        <View style={styles.controls}>
          <CatalogViewSwitch friendsOnly={friendsOnly} onChange={setFriendsOnly} />
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={onFriends ? "Search your friends' games" : "Search all games"}
            testID="add-game-search"
            onFocusChange={setSearchFocused}
            style={styles.search}
          />
        </View>

        {searched.length > 1 ? (
          <ScrollView
            ref={chipsRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={styles.chipsScroll}
            contentContainerStyle={styles.chips}
            testID="add-game-types"
          >
            <Chip
              label="All types"
              selected={activeCategory === null}
              onPress={() => pickCategory(null)}
              testID="add-game-type-all"
            />
            {searched.map((s) => (
              <Chip
                key={s.category}
                label={`${s.title} ${s.data.length}`}
                selected={activeCategory === s.category}
                onPress={() => pickCategory(activeCategory === s.category ? null : s.category)}
                onLayout={(e) => chipX.current.set(s.category, e.nativeEvent.layout.x)}
                testID={`add-game-type-${s.category}`}
              />
            ))}
          </ScrollView>
        ) : null}

        <View style={styles.body}>
          <GameCatalogList
            sections={sections}
            addingGameIds={addingIds}
            addedGameIds={addedIds}
            onAdd={(row: CatalogRow) => addRowMutation.mutate(row.game)}
            onOpen={(gameId) => router.push(routes.game(gameId) as Href)}
            openAny={pokesV2}
            refreshing={pull.refreshing}
            onRefresh={pull.onRefresh}
            empty={empty}
            testIDPrefix={onFriends ? "friends-games" : "catalog-games"}
          />
        </View>

        {/* On a phone the keyboard is up while searching; the footer would ride
            on it and squeeze the results, so it waits for the search to end. */}
        {searchFocused && Platform.OS !== "web" ? null : <AddByUrlFooter onAdded={onUrlAdded} />}
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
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
  controls: {
    gap: tokens.space.sm,
    paddingHorizontal: homeLayout.horizontalInset,
    paddingBottom: tokens.space.sm,
  },
  search: { backgroundColor: tokens.bg.surface },
  // flexGrow 0: a horizontal ScrollView in a column otherwise takes a share
  // of the screen's height on web.
  chipsScroll: { flexGrow: 0, flexShrink: 0 },
  chips: {
    gap: tokens.space.sm,
    paddingHorizontal: homeLayout.horizontalInset,
    paddingBottom: tokens.space.xs,
  },
  body: { flex: 1, minHeight: 0 },
});
