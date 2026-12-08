// Pokes v2: the challenge menu (docs/highscore-pokes-v2.md → "The challenge
// menu"). The title says what the sheet does ("Challenge a friend"), with the
// game and what is left today on one line under it. Then "Send a link" (the
// only place a challenge link is made), then friends who have not posted this
// game today in one list with no headers (friends with the game first, in the
// server's order). A tap on a row sends at once: its hand button becomes the
// same hand in yellow, with no button around it, while the sheet stays open.
//
// Thin: the candidates query lives here, every rule (row state, the one list
// and its 20-row cut, the line under the title) is in `lib/nudges.ts`, and
// sending is `usePokeSender`'s.

import { useQuery } from "@tanstack/react-query";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import type { ChallengeCandidate, GamesNudgeAllowance } from "@workshop/shared/games";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Avatar, Button, PixelIcon, Sheet, Text, tokens } from "../../theme";
import { challengeCandidatesKey, fetchChallengeCandidates } from "../api/challenges";
import { usePendingNudges } from "../hooks/usePendingNudges";
import {
  type ChallengeRowState,
  challengeMenuRows,
  challengeMenuSubtitle,
  challengeRowState,
} from "../lib/nudges";
import { withPendingNudgesOnMenu } from "../lib/pendingNudges";
import { challengeMenuQueryOptions } from "../lib/pokesQueries";

export interface ChallengeMenuTarget {
  gameId: string;
  gameTitle: string;
  periodKey: string;
  /** The viewer's own score for the day as their row shows it (`challengeShareScore`), for the link's share text. */
  score: string | null;
}

export interface ChallengeMenuSheetProps {
  visible: boolean;
  target: ChallengeMenuTarget | null;
  token: string | null;
  /** Friends this device is getting ready to send to (push setup): a spinner. */
  settingUpIds: ReadonlySet<string>;
  linkPending: boolean;
  onSend: (candidate: ChallengeCandidate, allowance: GamesNudgeAllowance) => void;
  onShareLink: () => void;
  onRequestClose: () => void;
  onClosed: () => void;
}

export function ChallengeMenuSheet({
  visible,
  target,
  token,
  settingUpIds,
  linkPending,
  onSend,
  onShareLink,
  onRequestClose,
  onClosed,
}: ChallengeMenuSheetProps) {
  const { height } = useWindowDimensions();
  const [showAll, setShowAll] = useState(false);
  const gameId = target?.gameId ?? "";
  const periodKey = target?.periodKey ?? "";
  // Fresh every time it opens, in one read: who has posted since changes by
  // the minute (`challengeMenuQueryOptions`).
  const pendingNudges = usePendingNudges();
  const query = useQuery({
    ...challengeMenuQueryOptions({
      queryKey: challengeCandidatesKey(gameId, periodKey),
      queryFn: () => fetchChallengeCandidates(gameId, periodKey, token),
      open: visible && !!target && !!token,
    }),
    // A send still out shows as sent (`lib/pendingNudges.ts`).
    select: (menu) => withPendingNudgesOnMenu(menu, pendingNudges),
  });
  const { refetch } = query;
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on open only
  useEffect(() => {
    if (visible) setShowAll(false);
  }, [visible, target?.gameId, target?.periodKey]);

  const data = query.data;
  const list = challengeMenuRows(data?.withGame ?? [], data?.withoutGame ?? [], showAll);
  const nobody = !!data && list.rows.length === 0;
  const subtitle = challengeMenuSubtitle(target?.gameTitle ?? "", data?.allowance);

  const row = (c: ChallengeCandidate) => (
    <CandidateRow
      key={c.id}
      candidate={c}
      state={challengeRowState(c, settingUpIds, data?.allowance)}
      onPress={() => data && onSend(c, data.allowance)}
    />
  );

  return (
    <Sheet
      visible={visible}
      onRequestClose={onRequestClose}
      onClosed={onClosed}
      testID="challenge-menu"
    >
      <View style={styles.header}>
        <Text variant="title" accessibilityRole="header" testID="challenge-menu-title">
          Challenge a friend
        </Text>
        <Text tone="secondary" numberOfLines={1} testID="challenge-menu-subtitle">
          {subtitle}
        </Text>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Send a challenge link for ${target?.gameTitle ?? "this game"}`}
        aria-busy={linkPending}
        onPress={onShareLink}
        disabled={linkPending}
        testID="challenge-menu-link"
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          styles.linkRow,
          (pressed || hovered) && styles.linkRowHover,
        ]}
      >
        <View style={styles.linkGlyph}>
          {linkPending ? (
            <ActivityIndicator size="small" color={tokens.neon.pink} />
          ) : (
            <PixelIcon name="link" size={24} color={tokens.neon.pink} />
          )}
        </View>
        <Text numberOfLines={1} style={styles.linkLabel}>
          Send a link
        </Text>
        <PixelIcon name="chevron-right" size={16} color={tokens.text.muted} />
      </Pressable>

      {query.isPending ? (
        <View style={styles.center} testID="challenge-menu-loading">
          <ActivityIndicator color={tokens.accent.default} />
        </View>
      ) : query.isError ? (
        <View style={styles.center} testID="challenge-menu-error">
          <Text tone="secondary" style={styles.centerText}>
            Couldn't load your friends.
          </Text>
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => void refetch()}
            loading={query.isFetching}
            testID="challenge-menu-retry"
          />
        </View>
      ) : nobody ? (
        <Text tone="secondary" style={styles.empty} testID="challenge-menu-empty">
          No friends left to challenge today.
        </Text>
      ) : (
        <ScrollView
          style={[styles.scroll, { maxHeight: Math.round(height * 0.55) }]}
          contentContainerStyle={styles.list}
          testID="challenge-menu-list"
        >
          {list.rows.map(row)}
          {list.hidden > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setShowAll(true)}
              style={styles.showAll}
              testID="challenge-menu-show-all"
            >
              <Text variant="label" tone="link">
                Show {list.hidden} more
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>
      )}

      <Button
        label="Done"
        variant="secondary"
        onPress={onRequestClose}
        testID="challenge-menu-done"
      />
    </Sheet>
  );
}

function CandidateRow({
  candidate,
  state,
  onPress,
}: {
  candidate: ChallengeCandidate;
  state: ChallengeRowState;
  onPress: () => void;
}) {
  const name = candidate.displayName ?? "Someone";
  const sent = state === "sent";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sent ? `Challenge sent to ${name}` : `Challenge ${name}`}
      aria-disabled={sent || state === "sending"}
      aria-busy={state === "sending"}
      onPress={onPress}
      disabled={sent || state === "sending"}
      testID={`challenge-menu-row-${candidate.id}`}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        !sent && (pressed || hovered) && styles.rowHover,
      ]}
    >
      <Avatar
        name={candidate.displayName}
        imageUrl={userAvatarImageUrl(candidate.id, candidate.avatarVersion)}
        size="md"
      />
      <Text numberOfLines={1} style={styles.rowName}>
        {name}
      </Text>
      {/* The action: a hand drawn as a button, a spinner while sending, then
          the same hand in the same place, yellow and with no button around it. */}
      <View
        style={[
          styles.hand,
          !sent && styles.handButton,
          // Spent: dimmed so it no longer looks tappable (a tap still toasts).
          state === "spent" && styles.spent,
        ]}
        testID={`challenge-menu-hand-${candidate.id}`}
      >
        {state === "sending" ? (
          <ActivityIndicator size="small" color={tokens.text.secondary} />
        ) : (
          <PixelIcon
            name="poke"
            size={24}
            color={sent ? tokens.neon.yellow : tokens.text.primary}
          />
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { gap: tokens.space.xs },
  linkRow: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingHorizontal: tokens.space.sm,
    borderRadius: tokens.radius.md,
    borderWidth: 1,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.raised,
  },
  linkRowHover: { opacity: 0.8 },
  linkGlyph: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  linkLabel: { flex: 1, minWidth: 0, color: tokens.neon.pink },
  center: { alignItems: "center", gap: tokens.space.md, paddingVertical: tokens.space.lg },
  centerText: { textAlign: "center" },
  empty: { paddingVertical: tokens.space.md, textAlign: "center" },
  // The rows' press fill bleeds past the text column; the scroll view makes
  // room for it so nothing overflows sideways.
  scroll: { marginHorizontal: -tokens.space.sm },
  list: { paddingHorizontal: tokens.space.sm },
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingHorizontal: tokens.space.sm,
    borderRadius: tokens.radius.md,
  },
  rowHover: { backgroundColor: tokens.bg.surface },
  rowName: { flex: 1, minWidth: 0 },
  // The border stays (transparent) once sent, so the hand does not move.
  hand: {
    width: 48,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.md,
    borderWidth: 1,
    borderColor: "transparent",
  },
  handButton: { borderColor: tokens.border.default, backgroundColor: tokens.bg.raised },
  spent: { opacity: 0.35 },
  showAll: { minHeight: 44, justifyContent: "center", paddingHorizontal: tokens.space.sm },
});
