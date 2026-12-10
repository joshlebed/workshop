// The game detail's pokes v2 pieces, drawn from what `useGameDetailExtras`
// decided. Presentational only.

import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { Fragment } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Avatar, Button, bodyType, PixelIcon, scoreType, Text, tokens } from "../../../theme";
import { useOpenProfile } from "../../hooks/useOpenProfile";
import type { AlsoPlay, PinnedChallengeScore as Pinned } from "../../lib/gameDetail";

/** Header Add, where Remove sits for a game in My Games. */
export function AddGameHeaderButton({
  title,
  pending,
  onPress,
}: {
  title: string;
  pending: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Add ${title} to your games`}
      onPress={onPress}
      disabled={pending}
      testID="game-board-add"
      hitSlop={6}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.addBtn,
        (pressed || hovered) && styles.addBtnHover,
      ]}
    >
      {pending ? (
        <ActivityIndicator size="small" color={tokens.accent.default} />
      ) : (
        <Text variant="label" style={styles.addLabel}>
          Add
        </Text>
      )}
    </Pressable>
  );
}

/** "Sam challenged you. 42 to beat." One line above the board. */
export function ChallengeBanner({ text }: { text: string }) {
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
export function PinnedChallengeScore({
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
    minWidth: 56,
    height: 36,
    paddingHorizontal: tokens.space.md,
    borderRadius: tokens.radius.sm,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.accent.muted,
    borderWidth: tokens.bezel,
    borderColor: tokens.neon.pink,
  },
  addBtnHover: { backgroundColor: `${tokens.accent.default}33` },
  addLabel: { ...bodyType("semibold"), color: tokens.neon.pinkTint },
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
