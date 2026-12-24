// Find games (`/games/add`): a full screen, reached from the home's last row
// and empty state, Post score's header and Manage library. Its own header
// switches to Manage library in place. One box over one list:
//
//   - a search box that takes a game's name, its site or its link. It
//     searches every game at once: what your friends play
//     (`GET /v1/games/discovery?includeOwned=1`, listed or not, with names)
//     merged with the catalog (`GET /v1/games/catalog`, operator-reviewed, see
//     docs/catalog-ops-runbook.md: a platform-wide count, never a name);
//   - chips: "Friends play", "Popular" (by player count), "Played before"
//     (`playedBefore` on the catalog read; `?chip=past` opens on it), then
//     each game type;
//   - one list (`GameCatalogList`, ordered by `lib/catalogSections`: games
//     you can still add first, what your friends play, then what everyone
//     plays; no headers).
//
// Every add is a row and happens in place: tap Add, the row's button turns
// into a grey check, keep browsing. Tapping a row opens the game. A link in
// the box that no game is at becomes a row too ("playplain.app · Add this link
// as a game"; spec §3.3: known dailies collapse onto their catalog row,
// unknown URLs get a link-preview title + favicon), and once added that row is
// the game. Nothing here reads the clipboard: a link is typed or pasted by hand.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type { Game, PlayedBeforeGame } from "@workshop/shared/games";
import { haptics } from "@workshop/ui";
import { type Href, useLocalSearchParams, useRouter } from "expo-router";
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
import {
  Button,
  Chip,
  EmptyState,
  homeLayout,
  PixelIcon,
  Screen,
  Text,
  tokens,
  useScreenLayout,
  useToast,
} from "../../../theme";
import { addGame, fetchGameCatalog, fetchGameDiscovery } from "../../api/games";
import { HeaderLink } from "../../components/HeaderLink";
import { SearchField } from "../../components/SearchField";
import {
  type CatalogChipKey,
  type CatalogLinkOffer,
  type CatalogRow,
  catalogChipLabel,
  catalogChips,
  catalogNoMatch,
  filterCatalogRows,
  mergeCatalogRows,
  popularCatalogRows,
  searchCatalog,
  sortCatalogRows,
  withLinkGames,
} from "../../lib/catalogSections";
import { isListdleLink, LISTDLE_PAGE_HELP, LISTDLE_PAGE_TITLE } from "../../lib/listdle";
import { goBack } from "../../lib/navigation";
import { useGamesRuntime } from "../../runtime";
import { useToday } from "../../state/viewDay";
import { GameCatalogList } from "./GameCatalogList";
import { ListdleLink } from "./ListdleLink";

export function AddGame() {
  const { wide } = useScreenLayout();
  const { token, routes } = useGamesRuntime();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const livePoll = useLivePollingInterval();
  const insets = useSafeAreaInsets();
  const todayKey = useToday();

  // Per-row add state so each row shows its own spinner / "✓ Added".
  const [addingIds, setAddingIds] = useState<string[]>([]);
  const [addedIds, setAddedIds] = useState<string[]>([]);
  // Links added on this visit and the game each became: the link's row turns
  // into that game's row, and a brand-new game (in neither read) stays listed.
  const [linkGames, setLinkGames] = useState<{ key: string; game: Game }[]>([]);
  // Past games added back on this visit: the server drops them from
  // `playedBefore`, and their rows stay under that chip as "Added".
  const [addedPast, setAddedPast] = useState<PlayedBeforeGame[]>([]);
  const [query, setQuery] = useState("");
  const params = useLocalSearchParams<{ chip?: string }>();
  const [chip, setChip] = useState<CatalogChipKey | null>(params.chip === "past" ? "past" : null);
  // The chip the screen opened on, until it has been scrolled into view.
  const openedOn = useRef(chip);
  // The chip row scrolls sideways; a chosen chip is scrolled into view so it
  // never sits half off the edge.
  const chipsRef = useRef<ScrollViewInstance>(null);
  const chipX = useRef(new Map<CatalogChipKey, number>());
  const showChip = (key: CatalogChipKey | null, animated: boolean) => {
    const x = key ? (chipX.current.get(key) ?? 0) : 0;
    chipsRef.current?.scrollTo({ x: Math.max(0, x - homeLayout.horizontalInset), animated });
  };
  const pickChip = (next: CatalogChipKey | null) => {
    openedOn.current = null;
    setChip(next);
    showChip(next, true);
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
  // One list from two reads: wait for both, so rows don't reorder when the
  // second lands. If one fails, the other still fills the list.
  const settling = discoveryQuery.isPending || catalogQuery.isPending;
  const failed = discoveryQuery.isError || catalogQuery.isError;
  const refetchAll = () => Promise.all([discoveryQuery.refetch(), catalogQuery.refetch()]);

  const playedBefore = catalogQuery.data?.playedBefore;
  const allRows = useMemo(
    () =>
      settling
        ? []
        : sortCatalogRows(
            withLinkGames(
              mergeCatalogRows(discoveryQuery.data?.games ?? [], catalogQuery.data?.games ?? [], [
                ...(playedBefore ?? []),
                ...addedPast,
              ]),
              linkGames.map((l) => l.game),
            ),
            addedIds,
          ),
    [
      settling,
      discoveryQuery.data,
      catalogQuery.data,
      playedBefore,
      addedPast,
      linkGames,
      addedIds,
    ],
  );
  const linkGameIds = useMemo(
    () => Object.fromEntries(linkGames.map((l) => [l.key, l.game.id])),
    [linkGames],
  );
  // Chips list what the search leaves; a chosen chip that is gone (a narrower
  // search) quietly means everything.
  const search = useMemo(
    () => searchCatalog(allRows, query, linkGameIds),
    [allRows, query, linkGameIds],
  );
  const chips = useMemo(
    () => catalogChips(search.rows, { added: addedIds, selected: chip }),
    [search.rows, addedIds, chip],
  );
  const activeChip = chip && chips.some((c) => c.key === chip) ? chip : null;
  // "Popular" reorders the whole list, and the search keeps whatever order it
  // is given, so a pasted link's own game still comes first.
  const rows = useMemo(
    () =>
      activeChip === "popular"
        ? searchCatalog(popularCatalogRows(allRows, addedIds), query, linkGameIds).rows
        : filterCatalogRows(search.rows, activeChip, Object.values(linkGameIds)),
    [search.rows, activeChip, allRows, addedIds, query, linkGameIds],
  );

  const invalidateGameLists = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.games.mine(todayKey) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.games.discovery() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.games.catalog }),
    ]);
  const markAdded = (gameId: string) => {
    setAddedIds((ids) => (ids.includes(gameId) ? ids : [...ids, gameId]));
    const past = playedBefore?.find((p) => p.game.id === gameId);
    if (past) setAddedPast((games) => [...games, past]);
  };

  // One-tap add of a row: stays on this screen, flips the row in place.
  const addRowMutation = useMutation({
    mutationFn: (game: Pick<Game, "id" | "url">) => addGame(game.url, token),
    onMutate: (game) => {
      setAddingIds((ids) => [...ids, game.id]);
    },
    onSuccess: async (_data, game) => {
      haptics.medium();
      markAdded(game.id);
      await invalidateGameLists();
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't add that game."), tone: "danger" });
    },
    onSettled: (_data, _e, game) => {
      setAddingIds((ids) => ids.filter((id) => id !== game.id));
    },
  });

  // Add of the link in the box: the same, and the link's row becomes the game.
  const addLinkMutation = useMutation({
    mutationFn: (link: CatalogLinkOffer) => addGame(link.url, token),
    onSuccess: async (data, link) => {
      haptics.medium();
      setLinkGames((prev) => [
        ...prev.filter((l) => l.key !== link.key),
        { key: link.key, game: data.game },
      ]);
      markAdded(data.game.id);
      await invalidateGameLists();
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't add that game."), tone: "danger" });
    },
  });
  const addLink = () => {
    if (search.link && !addLinkMutation.isPending) addLinkMutation.mutate(search.link);
  };

  const empty = search.link ? null : isListdleLink(query) ? (
    <EmptyState title={LISTDLE_PAGE_TITLE} description={LISTDLE_PAGE_HELP} />
  ) : settling ? (
    <ActivityIndicator color={tokens.accent.default} />
  ) : allRows.length > 0 ? (
    // Games exist; the search found none of them: the line, and where else to look.
    <>
      <EmptyState title={catalogNoMatch(query)} />
      <ListdleLink />
    </>
  ) : failed ? (
    <EmptyState
      title="Couldn't load games"
      description={errorMessage(discoveryQuery.error ?? catalogQuery.error)}
      action={<Button label="Retry" variant="secondary" onPress={() => refetchAll()} />}
    />
  ) : (
    <EmptyState title="No games yet" />
  );

  return (
    // The list shrinks above the iOS keyboard, so its last rows (and a link's
    // row) stay reachable while searching. keyboard-controller measures this
    // view in *parent* coordinates (onLayout, not measureInWindow) and the
    // root layout's top-edge SafeAreaView shifts every screen down by
    // `insets.top`, so without the offset the padding is short by exactly
    // that much (verified on iOS 26: 246pt applied vs a 309pt keyboard).
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={insets.top}
    >
      <Screen wide={wide} style={styles.root} testID="add-game-screen">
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
          <Text variant="heading" accessibilityRole="header" numberOfLines={1} style={styles.title}>
            Find games
          </Text>
          {/* Takes this screen's place, as Manage library's "Find games" takes
              its: Back from either goes to wherever the player came from. */}
          <HeaderLink
            icon="sliders"
            label="Manage library"
            onPress={() => router.replace(routes.manageLibrary() as Href)}
            testID="add-game-manage-library"
          />
        </View>

        <View style={styles.controls}>
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="Search or paste a game's link"
            testID="add-game-search"
            onSubmit={addLink}
            style={styles.search}
          />
        </View>

        {chips.length > 0 ? (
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
              label="All"
              selected={activeChip === null}
              onPress={() => pickChip(null)}
              testID="add-game-type-all"
            />
            {chips.map((c) => (
              <Chip
                key={c.key}
                label={catalogChipLabel(c)}
                selected={activeChip === c.key}
                onPress={() => pickChip(activeChip === c.key ? null : c.key)}
                onLayout={(e) => {
                  chipX.current.set(c.key, e.nativeEvent.layout.x);
                  // Once: a later layout (its count changed) must not undo the player's scroll.
                  if (openedOn.current === c.key) {
                    openedOn.current = null;
                    showChip(c.key, false);
                  }
                }}
                testID={`add-game-type-${c.key}`}
              />
            ))}
          </ScrollView>
        ) : null}

        <View style={styles.body}>
          <GameCatalogList
            wide={wide}
            rows={rows}
            addingGameIds={addingIds}
            addedGameIds={addedIds}
            onAdd={(row: CatalogRow) => addRowMutation.mutate(row.game)}
            onOpen={(gameId) => router.push(routes.game(gameId) as Href)}
            link={search.link}
            addingLink={addLinkMutation.isPending}
            onAddLink={addLink}
            onRefresh={refetchAll}
            empty={empty}
            // The end of the list. Not under a link the player is about to add:
            // they already have their game.
            end={rows.length > 0 && !search.link ? <ListdleLink /> : undefined}
            bottomInset={insets.bottom}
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
