// The empty home shows a catalog preview. Once there are scores to look at,
// keep a single button below 1–2 games and a quiet row from 3 games on.

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, homeLayout, PixelIcon, PullToRefresh, Text, tokens } from "../../../theme";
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
  if (size === "hero") return <AddMoreGamesHero onPress={onPress} />;
  return (
    <View style={styles.more} testID="games-add-more-card">
      <Button
        label={addMoreGamesButtonLabel(size)}
        onPress={onPress}
        size="md"
        style={styles.fitButton}
        testID="games-add-more-browse"
      />
    </View>
  );
}

function AddMoreGamesRow({ onPress }: { onPress: () => void }) {
  const label = "Add more games";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID="games-add-more-row"
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        (pressed || hovered) && styles.rowHover,
      ]}
    >
      <PixelIcon name="plus" size={16} color={tokens.neon.pink} />
      <Text variant="label" tone="secondary" style={styles.rowLabel}>
        {label}
      </Text>
      <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} />
    </Pressable>
  );
}

function AddMoreGamesHero({ onPress }: { onPress: () => void }) {
  const { token } = useGamesRuntime();
  const catalogQuery = useQuery({
    queryKey: queryKeys.games.catalog,
    queryFn: () => fetchGameCatalog(token),
    enabled: !!token,
    staleTime: 5 * 60_000,
  });
  const catalog = catalogQuery.data?.games ?? [];
  const teaser = catalogTeaser(catalog, EMPTY_IDS, 10);

  return (
    <View style={styles.hero} testID="games-add-more-hero">
      <View style={styles.strip} accessibilityElementsHidden importantForAccessibility="no">
        {teaser.length > 0 ? (
          teaser.map((g) =>
            g.iconUrl ? (
              <GameIcon key={g.id} gameId={g.id} style={styles.tile} fallback={null} />
            ) : null,
          )
        ) : (
          <PixelIcon name="gamepad" size={32} color={tokens.neon.pink} />
        )}
      </View>
      <Button
        label={addMoreGamesButtonLabel("hero")}
        onPress={onPress}
        size="lg"
        // As wide as its label, centred under the icons; never full width.
        style={styles.fitButton}
        testID="games-add-more-hero-browse"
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
  more: { marginTop: tokens.space.md },
  hero: {
    gap: tokens.space.xl,
    padding: tokens.space.xl,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  strip: {
    flexDirection: "row",
    gap: tokens.space.sm,
    flexWrap: "wrap",
    justifyContent: "center",
  },
  fitButton: { alignSelf: "center" },
  // Bare: the icon's own corners rounded like everything else, no frame.
  tile: { borderRadius: tokens.radius.sm, width: 52, height: 52 },
});

/**
 * The empty home: the card at full size and nothing above it,
 * friends or not. Replaces the old friends-first onboarding (no invite link:
 * the general invite link is retired).
 *
 * `trial` ("Trying today") sits with the card in the middle, not at the top: an
 * announcement closed up there would otherwise bring its X under the same finger.
 */
export function EmptyGamesHome({
  trial = null,
  onRefresh,
  onAddGame,
}: {
  trial?: ReactNode;
  onRefresh: () => Promise<unknown>;
  onAddGame: () => void;
}) {
  return (
    <PullToRefresh onRefresh={onRefresh}>
      <ScrollView contentContainerStyle={emptyStyles.scroll} testID="games-empty-home">
        {trial}
        <View style={emptyStyles.card}>
          <AddMoreGamesCard size="hero" onPress={onAddGame} />
        </View>
      </ScrollView>
    </PullToRefresh>
  );
}

const emptyStyles = StyleSheet.create({
  scroll: {
    flexGrow: 1,
    gap: tokens.space.sm,
    paddingTop: tokens.space.lg,
    paddingBottom: homeLayout.bottomInset,
    // Nothing else is on this home: the card sits in the middle of it.
    justifyContent: "center",
  },
  // The trial row brings its own side margins.
  card: { paddingHorizontal: homeLayout.horizontalInset },
});
