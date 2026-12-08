// Pokes v2: the challenge menu (docs/highscore-pokes-v2.md → "The challenge
// menu"). Friends who have not posted this game today, in one list with no
// headers (friends with the game first, in the server's order); a tap sends at
// once and the row's hand lights while the sheet stays open. The link icon top
// right shares the challenge link, the only place one is made.
//
// Thin: the candidates query lives here, every rule (row state, the one list
// and its 20-row cut, the footer) is in `lib/nudges.ts`, and sending is
// `usePokeSender`'s.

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
import { Avatar, Button, PixelIcon, Sheet, Text, tokens, uiType } from "../../theme";
import { challengeCandidatesKey, fetchChallengeCandidates } from "../api/challenges";
import {
  type ChallengeRowState,
  challengeMenuFooter,
  challengeMenuRows,
  challengeRowState,
} from "../lib/nudges";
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
  /** User ids with a send in flight on this game and day. */
  sendingIds: ReadonlySet<string>;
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
  sendingIds,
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
  const query = useQuery(
    challengeMenuQueryOptions({
      queryKey: challengeCandidatesKey(gameId, periodKey),
      queryFn: () => fetchChallengeCandidates(gameId, periodKey, token),
      open: visible && !!target && !!token,
    }),
  );
  const { refetch } = query;
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on open only
  useEffect(() => {
    if (visible) setShowAll(false);
  }, [visible, target?.gameId, target?.periodKey]);

  const data = query.data;
  const list = challengeMenuRows(data?.withGame ?? [], data?.withoutGame ?? [], showAll);
  const nobody = !!data && list.rows.length === 0;
  const footer = challengeMenuFooter(data?.allowance);

  const row = (c: ChallengeCandidate) => (
    <CandidateRow
      key={c.id}
      candidate={c}
      state={challengeRowState(c, sendingIds, data?.allowance)}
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
        <Text
          variant="game"
          numberOfLines={1}
          style={styles.title}
          accessibilityRole="header"
          testID="challenge-menu-title"
        >
          {target?.gameTitle ?? ""}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Share a challenge link for ${target?.gameTitle ?? "this game"}`}
          aria-busy={linkPending}
          onPress={onShareLink}
          disabled={linkPending}
          hitSlop={6}
          testID="challenge-menu-link"
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
            styles.linkBtn,
            (pressed || hovered) && styles.linkBtnHover,
          ]}
        >
          {linkPending ? (
            <ActivityIndicator size="small" color={tokens.text.secondary} />
          ) : (
            <PixelIcon name="link" size={24} color={tokens.text.secondary} />
          )}
        </Pressable>
      </View>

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
          No friends left to challenge today. Share a link with the link icon to challenge anyone.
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
              hitSlop={6}
              style={styles.showAll}
              testID="challenge-menu-show-all"
            >
              <Text style={styles.showAllText}>Show all ({list.hidden} more)</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      )}

      {footer && !nobody && !query.isPending && !query.isError ? (
        <Text variant="caption" tone="muted" style={styles.footer} testID="challenge-menu-footer">
          {footer}
        </Text>
      ) : null}
      <Button label="Done" variant="ghost" onPress={onRequestClose} testID="challenge-menu-done" />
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
      accessibilityLabel={sent ? `Challenged ${name}` : `Challenge ${name}`}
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
        size="sm"
      />
      <Text variant="label" numberOfLines={1} style={styles.rowName}>
        {name}
      </Text>
      {/* The poke hand alone, like a row hand: grey, a spinner, then lit. */}
      <View style={styles.rowState} testID={`challenge-menu-hand-${candidate.id}`}>
        {state === "sending" ? (
          <ActivityIndicator size="small" color={tokens.text.secondary} />
        ) : (
          // Spent: dimmed so it no longer looks tappable (a tap still toasts).
          <View style={state === "spent" ? styles.spent : null}>
            <PixelIcon
              name="poke"
              size={16}
              color={sent ? tokens.neon.yellow : tokens.text.secondary}
            />
          </View>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: tokens.space.md },
  title: { flex: 1, minWidth: 0 },
  linkBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
  },
  linkBtnHover: { backgroundColor: tokens.bg.surface },
  center: { alignItems: "center", gap: tokens.space.md, paddingVertical: tokens.space.lg },
  centerText: { textAlign: "center" },
  empty: { paddingVertical: tokens.space.md },
  // The rows' hover fill bleeds past the text column; the scroll view makes
  // room for it so nothing overflows sideways.
  scroll: { marginHorizontal: -tokens.space.xs },
  list: { gap: tokens.space.xs, paddingHorizontal: tokens.space.xs },
  row: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingHorizontal: tokens.space.xs,
    borderRadius: tokens.radius.sm,
  },
  rowHover: { backgroundColor: tokens.bg.surface },
  rowName: { flex: 1, minWidth: 0, color: tokens.text.primary },
  rowState: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
  spent: { opacity: 0.35 },
  showAll: { alignSelf: "flex-start", paddingVertical: tokens.space.sm },
  showAllText: { ...uiType(10), color: tokens.neon.pinkTint },
  footer: { textAlign: "center" },
});
