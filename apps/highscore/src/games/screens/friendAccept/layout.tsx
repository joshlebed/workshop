// Shared frames for the two link flows (`/friends/accept/:token`, `/g/:token`)
// and the steps after them. Two shapes, per DESIGN.md: a single framed panel
// for a one-decision screen (the invite preview, a dead link), and a full
// ruled page with a pinned footer for a step that lists rows.

import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar, Button, Card, Screen, Text, tokens } from "../../../theme";
import { useOpenProfile } from "../../hooks/useOpenProfile";

interface Person {
  userId: string;
  displayName: string | null;
}

export function Centered({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <View style={styles.center} testID={testID}>
      {children}
    </View>
  );
}

/** A dead end with one way out: a broken link, a failed accept, a sent request. */
export function LinkMessage({
  title,
  body,
  actionLabel,
  onAction,
  testID,
  bodyTestID,
  actionTestID,
}: {
  title: string;
  body: string;
  actionLabel: string;
  onAction: () => void;
  testID?: string;
  bodyTestID?: string;
  actionTestID?: string;
}) {
  return (
    <Centered testID={testID}>
      <Card style={styles.card} elevated>
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
        <Text tone="secondary" testID={bodyTestID}>
          {body}
        </Text>
        <Button label={actionLabel} onPress={onAction} testID={actionTestID} />
      </Card>
    </Centered>
  );
}

/** Who is asking, and the one decision: add them or not. */
export function InvitePreview({
  person,
  title,
  profileToken,
  onAdd,
  adding,
  onDecline,
  testID,
  testIDPrefix,
}: {
  person: Person;
  title: string;
  /** Play-link token that lets a non-friend open the sharer's profile. */
  profileToken?: string;
  onAdd: () => void;
  adding: boolean;
  onDecline: () => void;
  testID: string;
  testIDPrefix: string;
}) {
  const openProfile = useOpenProfile();
  const name = person.displayName?.trim() || "Someone";
  return (
    <Centered testID={testID}>
      <Card style={styles.card} elevated>
        <View style={styles.previewHead}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View ${name}'s profile`}
            onPress={() => openProfile(person.userId, profileToken)}
            style={({ pressed }) => pressed && styles.pressed}
            testID={`${testIDPrefix}-person`}
          >
            <Avatar
              name={person.displayName}
              imageUrl={userAvatarImageUrl(person.userId)}
              size="lg"
              testID={`${testIDPrefix}-avatar`}
            />
          </Pressable>
          <Text variant="title" accessibilityRole="header" style={styles.centerText}>
            {title}
          </Text>
          <Text tone="secondary" style={styles.centerText}>
            You'll see each other's daily scores on the games you both play.
          </Text>
        </View>
        <Button
          label={`Add ${name}`}
          onPress={onAdd}
          loading={adding}
          disabled={adding}
          testID={`${testIDPrefix}-button`}
        />
        <Button
          label="Not now"
          variant="ghost"
          onPress={onDecline}
          disabled={adding}
          testID={`${testIDPrefix}-decline`}
        />
      </Card>
    </Centered>
  );
}

/**
 * A step after the friendship exists: the new friend heads the page, the rows
 * scroll with it, and the step's actions stay pinned at the bottom.
 */
export function StepScreen({
  friend,
  caption,
  children,
  footer,
  testID,
}: {
  friend: Person;
  caption?: string | null;
  children?: ReactNode;
  footer?: ReactNode;
  testID: string;
}) {
  const insets = useSafeAreaInsets();
  const openProfile = useOpenProfile();
  const name = friend.displayName?.trim() || "your friend";
  return (
    <Screen testID={testID}>
      <ScrollView
        contentContainerStyle={styles.stepScroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.stepHead}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View ${name}'s profile`}
            onPress={() => openProfile(friend.userId)}
            style={({ pressed }) => pressed && styles.pressed}
            testID="friend-accept-friend"
          >
            <Avatar
              name={friend.displayName}
              imageUrl={userAvatarImageUrl(friend.userId)}
              size="lg"
            />
          </Pressable>
          <Text variant="title" accessibilityRole="header">
            You're friends with {name}
          </Text>
          {caption ? (
            <Text tone="secondary" testID={`${testID}-caption`}>
              {caption}
            </Text>
          ) : null}
        </View>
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
  previewHead: { alignItems: "center", gap: tokens.space.sm },
  centerText: { textAlign: "center" },
  pressed: { opacity: 0.6 },
  stepScroll: {
    paddingHorizontal: tokens.space.lg,
    paddingTop: tokens.space.xxl,
    paddingBottom: tokens.space.lg,
    gap: tokens.space.lg,
  },
  stepHead: { alignItems: "flex-start", gap: tokens.space.sm },
  footer: {
    paddingHorizontal: tokens.space.lg,
    paddingTop: tokens.space.md,
    gap: tokens.space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: tokens.border.default,
    backgroundColor: tokens.bg.canvas,
  },
});
