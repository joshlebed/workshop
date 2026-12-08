// Frames for the challenge-link landings and the old-link request landing.
// Lifted from the ruled-page rebuild of the friend-link flow (PR #648): a
// single framed panel for a dead end with one way out, a centred block for
// the challenge landings (picture, headline, game, buttons together), and a
// full ruled page with its actions pinned at the bottom for lists (DESIGN.md:
// ruled, not boxed).

import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import type { ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar, Button, Card, Screen, Text, tokens } from "../../../theme";

export function Centered({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <View style={styles.center} testID={testID}>
      {children}
    </View>
  );
}

/** A dead end with one way out: a broken link, a sent request. */
export function LinkMessage({
  title,
  body,
  actionLabel,
  onAction,
  secondary,
  testID,
}: {
  title: string;
  /** Optional: most dead ends need only the title (operator review). */
  body?: string;
  actionLabel: string;
  onAction: () => void;
  /** An optional quieter second action (e.g. "Try again" next to "Go home"). */
  secondary?: { label: string; onPress: () => void; testID?: string };
  testID: string;
}) {
  return (
    <Centered testID={testID}>
      <Card style={styles.card} elevated>
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
        {body ? (
          <Text tone="secondary" testID={`${testID}-body`}>
            {body}
          </Text>
        ) : null}
        <Button label={actionLabel} onPress={onAction} testID={`${testID}-action`} />
        {secondary ? (
          <Button
            label={secondary.label}
            variant="ghost"
            onPress={secondary.onPress}
            testID={secondary.testID}
          />
        ) : null}
      </Card>
    </Centered>
  );
}

/** A full page: content scrolls, the actions stay pinned at the bottom above the home indicator. */
export function PinnedPage({
  children,
  footer,
  testID,
}: {
  children: ReactNode;
  footer?: ReactNode;
  testID: string;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Screen testID={testID}>
      <ScrollView
        contentContainerStyle={styles.pageScroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
      {footer ? (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, tokens.space.lg) }]}>
          {footer}
        </View>
      ) : null}
    </Screen>
  );
}

/**
 * The challenge landings' frame: the picture, headline, game row and buttons
 * as one block in the middle of the screen (not content up top and actions
 * pinned at the bottom). Scrolls when it does not fit.
 */
export function CenteredPage({
  children,
  actions,
  testID,
}: {
  children: ReactNode;
  actions?: ReactNode;
  testID: string;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Screen testID={testID}>
      <ScrollView
        contentContainerStyle={[
          styles.centeredScroll,
          { paddingBottom: Math.max(insets.bottom, tokens.space.lg) },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.centeredBlock}>
          {children}
          {actions ? <View style={styles.centeredActions}>{actions}</View> : null}
        </View>
      </ScrollView>
    </Screen>
  );
}

/** A person at the top of a page: picture (tappable when `onPress`), name, one quiet line. */
export function PersonHead({
  person,
  title,
  line,
  onPress,
  testID,
}: {
  person: { userId: string; displayName: string | null; avatarVersion?: string | null };
  title: string;
  line?: string | null;
  onPress?: () => void;
  testID: string;
}) {
  const name = person.displayName?.trim() || "Someone";
  const avatar = (
    <Avatar
      name={person.displayName}
      imageUrl={userAvatarImageUrl(person.userId, person.avatarVersion)}
      size="lg"
      testID={`${testID}-avatar`}
    />
  );
  return (
    <View style={styles.personHead} testID={testID}>
      {onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View ${name}'s profile`}
          onPress={onPress}
          style={({ pressed }) => pressed && styles.pressed}
        >
          {avatar}
        </Pressable>
      ) : (
        avatar
      )}
      <Text variant="title" accessibilityRole="header">
        {title}
      </Text>
      {line ? (
        <Text tone="secondary" testID={`${testID}-line`}>
          {line}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The game the link is about, as a ruled row: icon, name (pixel face), and the
 * score to beat (pixel numerals, the words in Space Grotesk — DESIGN.md).
 */
export function ChallengeGameRow({
  game,
  score,
  testID,
}: {
  game: { title: string; iconUrl: string | null };
  /** Server-formatted (`score.display`); null = no score to show. */
  score: string | null;
  testID: string;
}) {
  return (
    <View style={styles.gameRow} testID={testID}>
      <View style={styles.gameIcon}>
        {game.iconUrl ? (
          <Image
            source={{ uri: game.iconUrl }}
            style={styles.gameIconImage}
            accessibilityIgnoresInvertColors
          />
        ) : (
          <Text style={styles.gameGlyph}>🎮</Text>
        )}
      </View>
      <View style={styles.gameText}>
        <Text variant="game" numberOfLines={2}>
          {game.title}
        </Text>
        {score ? (
          <View style={styles.scoreLine} testID={`${testID}-score`}>
            <Text variant="score" tone="spotlight">
              {score}
            </Text>
            <Text tone="secondary">to beat</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export const partStyles = StyleSheet.create({
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: tokens.border.default },
  centerText: { textAlign: "center" },
});

const styles = StyleSheet.create({
  center: {
    flex: 1,
    backgroundColor: tokens.bg.canvas,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: tokens.space.xl,
    gap: tokens.space.md,
  },
  card: { gap: tokens.space.md, maxWidth: 420, width: "100%", alignSelf: "center" },
  pressed: { opacity: 0.6 },
  pageScroll: {
    paddingHorizontal: tokens.space.lg,
    paddingTop: tokens.space.xxl,
    paddingBottom: tokens.space.lg,
    gap: tokens.space.lg,
  },
  centeredScroll: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: tokens.space.lg,
    paddingTop: tokens.space.xl,
  },
  centeredBlock: { gap: tokens.space.lg, width: "100%", maxWidth: 480, alignSelf: "center" },
  centeredActions: { gap: tokens.space.sm, marginTop: tokens.space.sm },
  footer: {
    paddingHorizontal: tokens.space.lg,
    paddingTop: tokens.space.md,
    gap: tokens.space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: tokens.border.default,
    backgroundColor: tokens.bg.canvas,
  },
  personHead: { alignItems: "flex-start", gap: tokens.space.sm },
  gameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingVertical: tokens.space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.border.default,
  },
  // Bare: no tile behind the icon (or the 🎮 when there is none).
  gameIcon: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  gameIconImage: { width: 48, height: 48, borderRadius: tokens.radius.sm },
  gameGlyph: { fontSize: 24 },
  gameText: { flex: 1, gap: tokens.space.sm },
  scoreLine: { flexDirection: "row", alignItems: "baseline", gap: tokens.space.sm },
});
