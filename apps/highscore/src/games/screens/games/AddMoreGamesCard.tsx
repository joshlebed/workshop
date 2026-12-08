// "Add more games" (pokes v2, docs/highscore-pokes-v2.md → "Home"): the one
// way from home into the catalog. Three sizes from `addMoreGamesSize`:
//
//   hero  — the whole empty home: what HighScore is for, and the way in.
//   large — under the last card while the player has 1–2 games.
//   row   — one quiet row from 3 games on.
//
// One action everywhere: open Add game. The icon strip is the catalog's most
// played games the player doesn't have (the same cached query as Add game's
// catalog view), so the card shows what is waiting rather than describing it.

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { Image, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, homeLayout, PixelIcon, Text, tokens } from "../../../theme";
import { fetchGameCatalog } from "../../api/games";
import { type AddMoreGamesSize, browseGamesLabel, catalogTeaser } from "../../lib/gameDetail";
import { useGamesRuntime } from "../../runtime";

const EMPTY_IDS: ReadonlySet<string> = new Set();

interface AddMoreGamesCardProps {
  size: AddMoreGamesSize;
  onPress: () => void;
}

export function AddMoreGamesCard({ size, onPress }: AddMoreGamesCardProps) {
  if (size === "row") return <AddMoreGamesRow onPress={onPress} />;
  return <AddMoreGamesPanel hero={size === "hero"} onPress={onPress} />;
}

function AddMoreGamesRow({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add more games"
      onPress={onPress}
      testID="games-add-more-row"
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        (pressed || hovered) && styles.rowHover,
      ]}
    >
      <PixelIcon name="plus" size={16} color={tokens.neon.pink} />
      <Text variant="label" tone="secondary" style={styles.rowLabel}>
        Add more games
      </Text>
      <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} />
    </Pressable>
  );
}

function AddMoreGamesPanel({ hero, onPress }: { hero: boolean; onPress: () => void }) {
  const { token } = useGamesRuntime();
  const catalogQuery = useQuery({
    queryKey: queryKeys.games.catalog,
    queryFn: () => fetchGameCatalog(token),
    enabled: !!token,
    staleTime: 5 * 60_000,
  });
  const catalog = catalogQuery.data?.games ?? [];
  const teaser = catalogTeaser(catalog, EMPTY_IDS, hero ? 10 : 5);
  const tile = hero ? 52 : 40;

  return (
    <View
      style={[styles.panel, hero && styles.panelHero]}
      testID={hero ? "games-add-more-hero" : "games-add-more-card"}
    >
      <View style={styles.strip} accessibilityElementsHidden importantForAccessibility="no">
        {teaser.length > 0 ? (
          teaser.map((g) =>
            g.iconUrl ? (
              <Image
                key={g.id}
                source={{ uri: g.iconUrl }}
                style={[styles.tile, { width: tile, height: tile }]}
                accessibilityIgnoresInvertColors
              />
            ) : null,
          )
        ) : (
          <View style={[styles.tile, styles.tileGlyph, { width: tile, height: tile }]}>
            <PixelIcon name="gamepad" size={hero ? 32 : 24} color={tokens.neon.pink} />
          </View>
        )}
      </View>
      <View style={styles.copy}>
        <Text variant={hero ? "title" : "heading"}>
          {hero ? "Pick your first game" : "Add more games"}
        </Text>
        <Text tone="secondary" style={styles.body}>
          {hero
            ? "Choose a daily puzzle from the catalog, play it, and post your score. Your board for it lives here."
            : "Browse the catalog and add a daily in one tap. Each game gets its own board here."}
        </Text>
      </View>
      <Button
        label={browseGamesLabel(catalogQuery.data ? catalog.length : null)}
        onPress={onPress}
        size={hero ? "lg" : "md"}
        testID={hero ? "games-add-more-hero-browse" : "games-add-more-browse"}
      />
      {hero ? (
        <Text variant="caption" tone="muted" style={styles.hint}>
          Got a link to a game? Paste it there.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: tokens.space.sm,
    minHeight: 44,
    marginTop: tokens.space.sm,
    borderRadius: tokens.radius.sm,
  },
  rowHover: { backgroundColor: tokens.bg.elevated },
  rowLabel: { color: tokens.text.secondary },
  panel: {
    gap: tokens.space.lg,
    marginTop: tokens.space.md,
    padding: tokens.space.lg,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  panelHero: { padding: tokens.space.xl, gap: tokens.space.xl, marginTop: 0 },
  strip: { flexDirection: "row", gap: tokens.space.sm, flexWrap: "wrap" },
  tile: {
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
  },
  tileGlyph: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.bg.elevated,
  },
  copy: { gap: tokens.space.sm },
  hint: { textAlign: "center", marginTop: -tokens.space.sm },
  body: { lineHeight: 22 },
});

/**
 * The empty home for a v2 viewer: the card at full size and nothing above it,
 * friends or not. Replaces the old friends-first onboarding (no invite link:
 * the general invite link is retired).
 */
export function EmptyGamesHome({ onAddGame }: { onAddGame: () => void }) {
  return (
    <ScrollView contentContainerStyle={emptyStyles.scroll} testID="games-empty-home">
      <AddMoreGamesCard size="hero" onPress={onAddGame} />
    </ScrollView>
  );
}

const emptyStyles = StyleSheet.create({
  scroll: {
    flexGrow: 1,
    paddingHorizontal: homeLayout.horizontalInset,
    paddingTop: tokens.space.lg,
    paddingBottom: homeLayout.bottomInset,
    // Nothing else is on this home: the card sits in the middle of it.
    justifyContent: "center",
  },
});
