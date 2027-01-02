// The game detail's pokes v2 pieces, drawn from what `useGameDetailExtras`
// decided. Presentational only.

import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { Fragment } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Avatar, Button, PixelIcon, scoreType, Text, tokens } from "../../../theme";
import { useOpenProfile } from "../../hooks/useOpenProfile";
import type { AlsoPlay, PinnedChallengeScore as Pinned } from "../../lib/gameDetail";
import type { useGameDetailExtras } from "./useGameDetailExtras";

export function AddGameFooterButton({
  hasDraft,
  title,
  pending,
  onPress,
}: {
  hasDraft: boolean;
  title: string;
  pending: boolean;
  onPress: () => void;
}) {
  const label = hasDraft ? "Add without posting" : "Add to My Games";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${title}`}
      onPress={onPress}
      disabled={pending}
      testID="game-board-add"
      accessibilityState={{ disabled: pending, busy: pending }}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.addBtn,
        hasDraft && styles.addWithDraft,
        (pressed || hovered) && styles.addBtnHover,
      ]}
    >
      {pending ? (
        <ActivityIndicator size="small" color={tokens.accent.default} />
      ) : (
        <>
          <PixelIcon name="plus" size={16} color={tokens.text.secondary} />
          <Text variant="label" tone="secondary" style={styles.addLabel}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

/** The challenge link this page was opened from, above the board: its line and its score. */
export function OpenedChallenge({
  extras,
  via,
}: {
  extras: ReturnType<typeof useGameDetailExtras>;
  /** The challenge token. */
  via: string | undefined;
}) {
  if (!extras.banner && !extras.pinned) return null;
  return (
    <View style={styles.challenge}>
      {extras.banner ? <ChallengeBanner text={extras.banner} /> : null}
      {extras.pinned ? (
        <PinnedChallengeScore
          pinned={extras.pinned}
          via={via}
          requested={extras.pinnedRequested}
          pending={extras.joinPending}
          onAdd={extras.onJoin}
        />
      ) : null}
    </View>
  );
}

/** "Sam challenged you. 42 to beat." One line above the board. */
function ChallengeBanner({ text }: { text: string }) {
  return (
    <View style={styles.banner} testID="game-board-challenge-banner">
      <PixelIcon name="zap" size={16} color={tokens.neon.yellow} />
      <Text variant="label" style={styles.bannerText}>
        {text}
      </Text>
    </View>
  );
}

/**
 * The challenger's one shared score, pinned on top of the board for a viewer
 * who is not their friend, with Add (the challenge link's join).
 */
function PinnedChallengeScore({
  pinned,
  requested,
  pending,
  onAdd,
  via,
}: {
  pinned: Pinned;
  requested: boolean;
  pending: boolean;
  onAdd: () => void;
  /** The challenge token: vouches a non-friend past the profile's 404. */
  via?: string;
}) {
  const openProfile = useOpenProfile();
  const open = () => openProfile(pinned.userId, via);
  return (
    <View style={styles.pinned} testID="game-board-pinned">
      <Text variant="overline" tone="muted">
        From the challenge
      </Text>
      <View style={styles.pinnedLine}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View ${pinned.name}'s profile`}
          onPress={open}
          style={({ pressed }) => [styles.pinnedPerson, pressed && styles.pressed]}
          testID="game-board-pinned-profile"
        >
          <Avatar
            name={pinned.name}
            imageUrl={userAvatarImageUrl(pinned.userId, pinned.avatarVersion)}
            size="sm"
          />
          <Text variant="label" numberOfLines={1} style={styles.pinnedName}>
            {pinned.name}
          </Text>
        </Pressable>
        <View style={styles.scoreBox} testID="game-board-pinned-score">
          <Text style={styles.scoreBoxText}>{pinned.display}</Text>
        </View>
      </View>
      {requested ? (
        <Text variant="caption" tone="muted" testID="game-board-pinned-requested">
          Request sent
        </Text>
      ) : (
        <Button
          label={pinned.addLabel}
          variant="secondary"
          onPress={onAdd}
          loading={pending}
          testID="game-board-pinned-add"
        />
      )}
    </View>
  );
}

/** "Also play: Sam, Riley +3" under the board. Each name opens that profile. */
export function AlsoPlayLine({ line }: { line: AlsoPlay }) {
  const openProfile = useOpenProfile();
  return (
    <Text variant="caption" tone="muted" style={styles.alsoPlay} testID="game-board-also-play">
      Also play:{" "}
      {line.people.map((p, i) => (
        <Fragment key={p.userId}>
          {i > 0 ? ", " : null}
          <Text
            variant="caption"
            tone="link"
            accessibilityRole="link"
            onPress={() => openProfile(p.userId)}
            testID={`game-board-also-play-${p.userId}`}
          >
            {p.name}
          </Text>
        </Fragment>
      ))}
      {line.more > 0 ? ` +${line.more}` : null}
    </Text>
  );
}

const styles = StyleSheet.create({
  addBtn: {
    alignSelf: "center",
    marginTop: tokens.space.lg,
    flexDirection: "row",
    gap: tokens.space.xs,
    minHeight: 44,
    paddingHorizontal: tokens.space.md,
    borderRadius: tokens.radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  addWithDraft: { marginTop: tokens.space.xs },
  addLabel: { textDecorationLine: "underline" },
  addBtnHover: { backgroundColor: tokens.bg.elevated },
  challenge: { paddingHorizontal: tokens.space.xl },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    paddingVertical: tokens.space.sm,
    borderBottomWidth: tokens.bezel,
    borderBottomColor: tokens.border.default,
  },
  bannerText: { flex: 1, minWidth: 0, color: tokens.text.primary },
  pinned: {
    gap: tokens.space.sm,
    paddingVertical: tokens.space.md,
    borderBottomWidth: tokens.bezel,
    borderBottomColor: tokens.border.default,
  },
  pinnedLine: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  pinnedName: { flex: 1, minWidth: 0, color: tokens.text.primary },
  pinnedPerson: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
  },
  pressed: { opacity: 0.6 },
  scoreBox: {
    flexShrink: 0,
    minWidth: 32,
    paddingHorizontal: tokens.space.sm,
    paddingVertical: 4,
    alignItems: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
  },
  scoreBoxText: { ...scoreType(10), lineHeight: 14, color: tokens.text.primary },
  alsoPlay: { marginTop: tokens.space.md },
});
