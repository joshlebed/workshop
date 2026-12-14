// "Add more games" (apps/highscore/CLAUDE.md → "Game detail for any game,
// challenges, and "Add more games"): the one
// way from home into the catalog. Three sizes from `addMoreGamesSize`:
//
//   hero  — the whole empty home: the icons and one "Add some games" button.
//   large — under the last card while the player has 1–2 games: the icons
//           and one "Add more games" button.
//
// No title, body or hint on either (operator review): the icons and the
// button say it.
//   row   — one quiet row from 3 games on.
//
// One action everywhere: open Add game. The icon strip is the catalog's most
// played games the player doesn't have (the same cached query as Add game's
// catalog view), so the card shows what is waiting rather than describing it.
// Icons are bare: no frame or tile behind them.

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, homeLayout, PixelIcon, Text, tokens } from "../../../theme";
import { fetchGameCatalog } from "../../api/games";
import { GameIcon } from "../../components/GameIcon";
import {
  type AddMoreGamesSize,
  addMoreGamesButtonLabel,
  catalogTeaser,
} from "../../lib/gameDetail";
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
  const tile = hero ? 52 : 36;

  return (
    <View
      style={[styles.panel, hero && styles.panelHero]}
      testID={hero ? "games-add-more-hero" : "games-add-more-card"}
    >
      <View style={styles.strip} accessibilityElementsHidden importantForAccessibility="no">
        {teaser.length > 0 ? (
          teaser.map((g) =>
            g.iconUrl ? (
              <GameIcon
                key={g.id}
                gameId={g.id}
                style={[styles.tile, { width: tile, height: tile }]}
                fallback={null}
              />
            ) : null,
          )
        ) : (
          <PixelIcon name="gamepad" size={hero ? 32 : 24} color={tokens.neon.pink} />
        )}
      </View>
      <Button
        label={addMoreGamesButtonLabel(hero ? "hero" : "large")}
        onPress={onPress}
        size={hero ? "lg" : "md"}
        // As wide as its label, centred under the icons; never full width.
        style={styles.fitButton}
        testID={hero ? "games-add-more-hero-browse" : "games-add-more-browse"}
      />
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
    gap: tokens.space.md,
    marginTop: tokens.space.md,
    padding: tokens.space.md,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  panelHero: { padding: tokens.space.xl, gap: tokens.space.xl, marginTop: 0 },
  strip: {
    flexDirection: "row",
    gap: tokens.space.sm,
    flexWrap: "wrap",
    justifyContent: "center",
  },
  fitButton: { alignSelf: "center" },
  // Bare: the icon's own corners rounded like everything else, no frame.
  tile: { borderRadius: tokens.radius.sm },
});

/**
 * The empty home: the card at full size and nothing above it,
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
