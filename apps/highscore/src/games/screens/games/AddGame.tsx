import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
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
  type BrowseFilter,
  type CatalogRow,
  catalogNoMatch,
  catalogTypeChips,
  gameResults,
  mergeGames,
  sortCatalogRows,
} from "../../lib/catalogSections";
import { goBack } from "../../lib/navigation";
import { useGamesRuntime } from "../../runtime";
import { useToday } from "../../state/viewDay";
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
  // Per-row add state so each row shows its own spinner / "✓ Added" pill.
  const [addingIds, setAddingIds] = useState<string[]>([]);
  const [addedIds, setAddedIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<BrowseFilter>(null);

  // The chip row scrolls sideways; a chosen chip is scrolled into view so it
  // never sits half off the edge.
  const chipsRef = useRef<ScrollViewInstance>(null);
  const chipX = useRef(new Map<BrowseFilter, number>());
  const revealChip = (next: BrowseFilter, animated: boolean) => {
    const x = next ? (chipX.current.get(next) ?? 0) : 0;
    chipsRef.current?.scrollTo({ x: Math.max(0, x - homeLayout.horizontalInset), animated });
  };
  const pickCategory = (next: BrowseFilter) => {
    setCategory(next);
    revealChip(next, true);
  };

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
  const refresh = () => Promise.all([discoveryQuery.refetch(), catalogQuery.refetch()]);
  const searching = !!query.trim();
  const allRows = useMemo(
    () =>
      sortCatalogRows(
        mergeGames(discoveryQuery.data?.games ?? [], catalogQuery.data?.games ?? []),
        addedIds,
        searching,
      ),
    [discoveryQuery.data, catalogQuery.data, addedIds, searching],
  );
  const chips = useMemo(() => catalogTypeChips(allRows), [allRows]);
  const friendGameCount = discoveryQuery.data?.games.length ?? 0;
  const activeCategory =
    category === "friends"
      ? friendGameCount
        ? category
        : null
      : chips.some((c) => c.category === category)
        ? category
        : null;
  const { rows, link } = gameResults(allRows, query, activeCategory);
  const loading = discoveryQuery.isPending || catalogQuery.isPending;
  const failed = discoveryQuery.isError || catalogQuery.isError;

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

  const addLink = useMutation({
    mutationFn: (url: string) => addGame(url, token),
    onSuccess: async ({ game }) => {
      haptics.medium();
      await invalidateGameLists();
      showToast({ message: `Added ${game.title}`, tone: "success" });
      goBack(routes.home);
    },
    onError: (error) =>
      showToast({ message: errorMessage(error, "Couldn't add that game."), tone: "danger" }),
  });

  const empty = loading ? (
    <ActivityIndicator color={tokens.neon.pink} />
  ) : link || failed ? null : (
    <EmptyState title={searching ? catalogNoMatch(query) : "The catalog is empty"} />
  );

  return (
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
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="Search all games or paste a link"
            testID="add-game-search"
            link={!!link}
            maxLength={2000}
            style={styles.search}
          />
        </View>

        {!searching && (chips.length > 1 || friendGameCount > 0) ? (
          <ScrollView
            ref={chipsRef}
            onContentSizeChange={() => revealChip(activeCategory, false)}
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={styles.chipsScroll}
            contentContainerStyle={styles.chips}
            testID="add-game-types"
          >
            <Chip
              label={`All ${allRows.length}`}
              selected={activeCategory === null}
              onPress={() => pickCategory(null)}
              testID="add-game-type-all"
            />
            {friendGameCount ? (
              <Chip
                label={`Friends play ${friendGameCount}`}
                selected={activeCategory === "friends"}
                onPress={() => pickCategory(activeCategory === "friends" ? null : "friends")}
                onLayout={(e) => chipX.current.set("friends", e.nativeEvent.layout.x)}
                testID="add-game-type-friends"
              />
            ) : null}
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
            key={searching ? (link ? "link" : "search") : (activeCategory ?? "all")}
            header={
              <>
                {failed ? (
                  <Button
                    variant="secondary"
                    label="Some games unavailable · Retry"
                    onPress={refresh}
                  />
                ) : null}
                {link && !loading ? (
                  <View style={styles.link}>
                    <View style={styles.linkText}>
                      <PixelIcon name="link" size={24} color={tokens.text.secondary} />
                      <Text variant="heading" style={styles.destination} numberOfLines={3}>
                        {link.destination}
                      </Text>
                    </View>
                    <Button
                      label="Add from link"
                      testID="add-game-submit"
                      onPress={() => addLink.mutate(link.url)}
                      loading={addLink.isPending}
                      disabled={addLink.isPending}
                    />
                  </View>
                ) : null}
                {link && rows.length ? (
                  <Text variant="overline" tone="secondary">
                    Games on this site
                  </Text>
                ) : null}
              </>
            }
            rows={rows}
            addingGameIds={addingIds}
            addedGameIds={addedIds}
            onAdd={(row: CatalogRow) => addRowMutation.mutate(row.game)}
            onOpen={(gameId) => router.push(routes.game(gameId) as Href)}
            openAny={pokesV2}
            onRefresh={refresh}
            empty={empty}
            testIDPrefix="catalog-games"
          />
        </View>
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
    paddingHorizontal: homeLayout.horizontalInset,
    paddingBottom: tokens.space.sm,
  },
  search: {
    minHeight: 48,
    backgroundColor: tokens.bg.elevated,
    borderColor: tokens.border.default,
    borderWidth: tokens.bezel,
  },
  link: {
    padding: tokens.space.lg,
    gap: tokens.space.lg,
    backgroundColor: tokens.bg.surface,
    borderColor: tokens.border.default,
    borderWidth: tokens.bezel,
    borderRadius: tokens.radius.sm,
    marginBottom: tokens.space.lg,
  },
  linkText: { flexDirection: "row", alignItems: "center", gap: tokens.space.md },
  destination: { flex: 1 },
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
