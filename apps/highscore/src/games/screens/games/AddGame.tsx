// Add a game — a full screen (like Paste score), reached from the home
// action bar's "Add game" and the empty state.
//
// Unified catalog architecture:
//   - Header: Back · "Add game" · "By link" (opens a focused URL sheet).
//   - One omnibox (`SearchField`): searches the entire merged catalog
//     (friends' games — listed or unlisted — plus every official catalog game),
//     always ranked friends-played first, then everyone else. Typing or pasting
//     a URL matches existing games (including `GAME_URL_ALIASES`) or offers an
//     inline "Add game from link" row with zero clipboard sniffing.
//   - Type chips (`catalogTypeChips`) filter the merged results; one flat list
//     with no type headers (`GameCatalogList`).
//   - One-tap Add flips the row in place to a quiet grey "✓ Added" and keeps
//     its position on this visit; adding by URL returns home with a toast.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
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
import { usePokesV2 } from "../../../lib/pokesV2";
import {
  Button,
  bodyType,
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
import { SearchField } from "../../components/SearchField";
import {
  addByUrlOffer,
  type CatalogRow,
  catalogNoMatch,
  catalogTypeChips,
  filterCatalogRows,
  mergeCatalogRows,
  sortCatalogRows,
} from "../../lib/catalogSections";
import { goBack } from "../../lib/navigation";
import { useGamesRuntime } from "../../runtime";
import { useToday } from "../../state/viewDay";
import { AddByUrlSheet } from "./addByUrl/AddByUrlSheet";
import { useAddByUrl } from "./addByUrl/useAddByUrl";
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

  // Per-row add state so each row shows its own spinner / "✓ Added" state.
  const [addingIds, setAddingIds] = useState<string[]>([]);
  const [addedIds, setAddedIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<GameCategory | null>(null);
  const [linkSheetOpen, setLinkSheetOpen] = useState(false);

  // The chip row scrolls sideways; a chosen chip is scrolled into view so it
  // never sits half off the edge.
  const chipsRef = useRef<ScrollViewInstance>(null);
  const chipX = useRef(new Map<GameCategory, number>());
  const pickCategory = (next: GameCategory | null) => {
    setCategory(next);
    const x = next ? (chipX.current.get(next) ?? 0) : 0;
    chipsRef.current?.scrollTo({ x: Math.max(0, x - homeLayout.horizontalInset), animated: true });
  };

  // Both endpoints run in parallel and merge on the client into one ranked
  // catalog: friends' games (including unlisted) first, then official catalog.
  const discoveryQuery = useQuery({
    queryKey: queryKeys.games.discovery(),
    queryFn: () => fetchGameDiscovery(token, { includeOwned: true }),
    enabled: !!token,
    refetchInterval: livePoll,
  });
  const catalogQuery = useQuery({
    queryKey: queryKeys.games.catalog,
    queryFn: () => fetchGameCatalog(token),
    enabled: !!token,
    refetchInterval: livePoll,
  });

  const allRows = useMemo(
    () =>
      sortCatalogRows(
        mergeCatalogRows(discoveryQuery.data?.games ?? [], catalogQuery.data?.games ?? []),
        addedIds,
      ),
    [discoveryQuery.data, catalogQuery.data, addedIds],
  );

  // Chips list the types the search leaves; a chosen type that is gone
  // quietly resets to every type.
  const searched = useMemo(
    () => filterCatalogRows(allRows, { query, category: null }),
    [allRows, query],
  );
  const chips = useMemo(() => catalogTypeChips(searched), [searched]);
  const activeCategory = category && chips.some((c) => c.category === category) ? category : null;
  const rows = useMemo(
    () => filterCatalogRows(searched, { query: "", category: activeCategory }),
    [searched, activeCategory],
  );
  const urlOffer = useMemo(() => addByUrlOffer(query, allRows), [query, allRows]);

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

  // URL add (inline omnibox row or "By link" sheet): adds the game and returns home.
  const onUrlAdded = async (game: Game) => {
    await invalidateGameLists();
    showToast({ message: `Added ${game.title}`, tone: "success" });
    goBack(routes.home);
  };
  const inlineUrlAdd = useAddByUrl(onUrlAdded);

  const refetchAll = () => Promise.all([discoveryQuery.refetch(), catalogQuery.refetch()]);

  // Wait while both queries are still loading so friends' games don't pop in
  // above catalog games a beat later; if one fails, show what succeeded.
  const loading =
    (discoveryQuery.isPending && catalogQuery.isPending) ||
    ((discoveryQuery.isPending || catalogQuery.isPending) && allRows.length === 0);
  const bothErrored = discoveryQuery.isError && catalogQuery.isError;

  const empty = loading ? (
    <ActivityIndicator color={tokens.accent.default} />
  ) : allRows.length > 0 ? (
    // Games exist; the non-URL search found none of them.
    <EmptyState title={catalogNoMatch(query)} />
  ) : bothErrored ? (
    <EmptyState
      title="Couldn't load games"
      description={errorMessage(catalogQuery.error ?? discoveryQuery.error)}
      action={<Button label="Retry" variant="secondary" onPress={() => refetchAll()} />}
    />
  ) : (
    <EmptyState
      title="No games yet"
      description="Use By link above or paste a game's web address to add one."
      action={<Button label="Add by link" onPress={() => setLinkSheetOpen(true)} />}
    />
  );

  return (
    // Keep keyboardVerticalOffset={insets.top} under the root SafeAreaView so
    // iOS keyboard padding lifts the scrollable list cleanly while searching.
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

          <View pointerEvents="none" style={styles.headerTitleWrap}>
            <Text variant="title">Add game</Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add game by link"
            onPress={() => {
              haptics.selection();
              setLinkSheetOpen(true);
            }}
            testID="add-game-open-link-sheet"
            hitSlop={8}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
              styles.linkTrigger,
              (pressed || hovered) && styles.linkTriggerPressed,
            ]}
          >
            <PixelIcon name="link" size={16} color={tokens.neon.pinkTint} />
            <Text style={styles.linkTriggerLabel}>By link</Text>
          </Pressable>
        </View>

        <View style={styles.controls}>
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="Search games or paste a link"
            leadingIcon={urlOffer ? "link" : "search"}
            returnKeyType={urlOffer ? "go" : "search"}
            onSubmitEditing={urlOffer ? () => inlineUrlAdd.submit(urlOffer.raw) : undefined}
            testID="add-game-search"
            style={styles.search}
          />
        </View>

        {chips.length > 1 ? (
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
            {chips.map((c) => (
              <Chip
                key={c.category}
                label={`${c.title} ${c.count}`}
                selected={activeCategory === c.category}
                onPress={() => pickCategory(activeCategory === c.category ? null : c.category)}
                onLayout={(e) => chipX.current.set(c.category, e.nativeEvent.layout.x)}
                testID={`add-game-type-${c.category}`}
              />
            ))}
          </ScrollView>
        ) : null}

        <View style={styles.body}>
          <GameCatalogList
            rows={rows}
            addingGameIds={addingIds}
            addedGameIds={addedIds}
            onAdd={(row: CatalogRow) => addRowMutation.mutate(row.game)}
            onOpen={(gameId) => router.push(routes.game(gameId) as Href)}
            openAny={pokesV2}
            urlOffer={urlOffer}
            addingUrl={inlineUrlAdd.pending}
            onAddUrl={(raw) => inlineUrlAdd.submit(raw)}
            onRefresh={refetchAll}
            empty={empty}
            testIDPrefix="catalog-games"
          />
        </View>

        <AddByUrlSheet
          visible={linkSheetOpen}
          onRequestClose={() => setLinkSheetOpen(false)}
          onAdded={onUrlAdded}
        />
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
    paddingRight: homeLayout.horizontalInset,
    paddingTop: tokens.space.xl,
    paddingBottom: tokens.space.sm,
  },
  headerTitleWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    top: tokens.space.xl,
    bottom: tokens.space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  navButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.md,
  },
  navButtonPressed: { backgroundColor: tokens.bg.elevated },
  linkTrigger: {
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.sm,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  linkTriggerPressed: {
    backgroundColor: tokens.bg.elevated,
    borderColor: tokens.neon.pink,
  },
  linkTriggerLabel: {
    ...bodyType("semibold"),
    fontSize: 14,
    lineHeight: 18,
    color: tokens.neon.pinkTint,
  },
  controls: {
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
