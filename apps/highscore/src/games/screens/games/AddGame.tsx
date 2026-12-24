// Add a game — a full screen (like Paste score), reached from the home
// action bar's "Add game" and the empty state. One box over one list:
//
//   - a search box that takes a game's name, its site or its link. It
//     searches every game at once: what your friends play
//     (`GET /v1/games/discovery?includeOwned=1`, listed or not, with names)
//     merged with the catalog (`GET /v1/games/catalog`, operator-reviewed, see
//     docs/catalog-ops-runbook.md: a platform-wide count, never a name);
//   - chips that narrow the list: "Friends play", then each game type;
//   - one list (`GameCatalogList`, ordered by `lib/catalogSections`: games
//     you can still add first, what your friends play, then what everyone
//     plays; no headers).
//
// Every add is a row and happens in place: tap Add, the row's button turns
// into a grey check, keep browsing. Tapping a row opens the game. A link in
// the box that no game is at becomes a row too ("playplain.app · Add this link
// as a game"; spec §3.3: known dailies collapse onto their catalog row,
// unknown URLs get a link-preview title + favicon), and once added that row is
// the game. For a player who looks for a button first, the header's "By link"
// opens a sheet with one field for the link (`AddByUrlSheet`); that add also
// stays here, with a toast since its row may be off screen. Nothing here reads
// the clipboard: a link is typed or pasted by hand.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import { type Game, normalizeGameUrl } from "@workshop/shared/games";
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
  useScreenLayout,
  useToast,
} from "../../../theme";
import { addGame, fetchGameCatalog, fetchGameDiscovery } from "../../api/games";
import { SearchField } from "../../components/SearchField";
import {
  type CatalogChipKey,
  type CatalogLinkOffer,
  type CatalogRow,
  catalogChips,
  catalogNoMatch,
  filterCatalogRows,
  mergeCatalogRows,
  searchCatalog,
  sortCatalogRows,
  withLinkGames,
} from "../../lib/catalogSections";
import { isListdleLink, LISTDLE_PAGE_HELP, LISTDLE_PAGE_TITLE } from "../../lib/listdle";
import { goBack } from "../../lib/navigation";
import { useGamesRuntime } from "../../runtime";
import { useToday } from "../../state/viewDay";
import { AddByUrlSheet } from "./addByUrl/AddByUrlSheet";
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
  const [query, setQuery] = useState("");
  const [chip, setChip] = useState<CatalogChipKey | null>(null);
  const [linkSheetOpen, setLinkSheetOpen] = useState(false);
  // The chip row scrolls sideways; a chosen chip is scrolled into view so it
  // never sits half off the edge.
  const chipsRef = useRef<ScrollViewInstance>(null);
  const chipX = useRef(new Map<CatalogChipKey, number>());
  const pickChip = (next: CatalogChipKey | null) => {
    setChip(next);
    const x = next ? (chipX.current.get(next) ?? 0) : 0;
    chipsRef.current?.scrollTo({ x: Math.max(0, x - homeLayout.horizontalInset), animated: true });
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

  const allRows = useMemo(
    () =>
      settling
        ? []
        : sortCatalogRows(
            withLinkGames(
              mergeCatalogRows(discoveryQuery.data?.games ?? [], catalogQuery.data?.games ?? []),
              linkGames.map((l) => l.game),
            ),
            addedIds,
          ),
    [settling, discoveryQuery.data, catalogQuery.data, linkGames, addedIds],
  );
  // Chips list what the search leaves; a chosen chip that is gone (a narrower
  // search) quietly means everything.
  const search = useMemo(
    () =>
      searchCatalog(allRows, query, Object.fromEntries(linkGames.map((l) => [l.key, l.game.id]))),
    [allRows, query, linkGames],
  );
  const chips = useMemo(() => catalogChips(search.rows), [search.rows]);
  const activeChip = chip && chips.some((c) => c.key === chip) ? chip : null;
  const rows = useMemo(() => filterCatalogRows(search.rows, activeChip), [search.rows, activeChip]);

  const invalidateGameLists = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.games.mine(todayKey) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.games.discovery() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.games.catalog }),
    ]);
  const markAdded = (gameId: string) =>
    setAddedIds((ids) => (ids.includes(gameId) ? ids : [...ids, gameId]));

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

  // Add from the "By link" sheet: the same add, then the sheet closes and a
  // toast names the game (its row may be anywhere in the list).
  const sheetLinkMutation = useMutation({
    mutationFn: (url: string) => addGame(url, token),
    onSuccess: async (data, url) => {
      haptics.medium();
      setLinkGames((prev) => [
        ...prev.filter((l) => l.game.id !== data.game.id),
        { key: normalizeGameUrl(url) ?? url, game: data.game },
      ]);
      markAdded(data.game.id);
      setLinkSheetOpen(false);
      showToast({ message: `Added ${data.game.title}`, tone: "success" });
      await invalidateGameLists();
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't add that game."), tone: "danger" });
    },
  });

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
          {/* Centred on the screen, whatever the two sides' widths. */}
          <View pointerEvents="none" style={styles.headerTitle}>
            <Text variant="title">Add game</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add a game by link"
            onPress={() => setLinkSheetOpen(true)}
            testID="add-game-open-link-sheet"
            hitSlop={8}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
              styles.linkButton,
              (pressed || hovered) && styles.linkButtonPressed,
            ]}
          >
            <PixelIcon name="link" size={16} color={tokens.neon.pinkTint} />
            <Text style={styles.linkButtonLabel}>By link</Text>
          </Pressable>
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
                label={`${c.title} ${c.count}`}
                selected={activeChip === c.key}
                onPress={() => pickChip(activeChip === c.key ? null : c.key)}
                onLayout={(e) => chipX.current.set(c.key, e.nativeEvent.layout.x)}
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
      <AddByUrlSheet
        visible={linkSheetOpen}
        adding={sheetLinkMutation.isPending}
        onRequestClose={() => {
          if (!sheetLinkMutation.isPending) setLinkSheetOpen(false);
        }}
        onSubmit={(url) => sheetLinkMutation.mutate(url)}
      />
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
  headerTitle: {
    position: "absolute",
    left: 0,
    right: 0,
    top: tokens.space.xl,
    bottom: tokens.space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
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
