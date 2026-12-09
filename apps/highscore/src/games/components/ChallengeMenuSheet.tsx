// Pokes v2: the challenge menu (docs/highscore-pokes-v2.md → "The challenge
// menu"). The title says what the sheet does ("Challenge a friend"), with the
// game and what is left today on one line under it. Then "Send a link" (the
// only place a challenge link is made), then friends who have not posted this
// game today in one list with no headers (friends with the game first, in the
// server's order). A tap on a row sends at once: its hand button becomes the
// same hand in yellow, with no button around it, while the sheet stays open.
//
// A long list (more than `CHALLENGE_MENU_SEARCH_MIN` friends) gets a quiet
// search field above it, the way share sheets do: never focused on open, so
// the keyboard stays down until someone taps it. Typing searches every
// friend in the menu (past the 20-row cut); the field and "Send a link" stay
// put while the rows scroll under them. While a search is typed the list keeps
// the height it had, so the sheet doesn't jump with each letter, and with the
// iOS keyboard up the list shrinks so the field stays on screen.
//
// Thin: the candidates query lives here, every rule (row state, the one list
// and its 20-row cut, the search, the line under the title) is in
// `lib/nudges.ts`, and sending is `usePokeSender`'s.

import { useQuery } from "@tanstack/react-query";
import type { ChallengeCandidate, GamesNudgeAllowance } from "@workshop/shared/games";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Button, bodyType, PixelIcon, Sheet, Text, tokens } from "../../theme";
import { challengeCandidatesKey, fetchChallengeCandidates } from "../api/challenges";
import { usePendingNudges } from "../hooks/usePendingNudges";
import {
  type ChallengeRowState,
  challengeMenuNoMatch,
  challengeMenuRows,
  challengeMenuSearchRows,
  challengeMenuSearchShown,
  challengeMenuSubtitle,
  challengeRowState,
} from "../lib/nudges";
import { withPendingNudgesOnMenu } from "../lib/pendingNudges";
import { challengeMenuQueryOptions } from "../lib/pokesQueries";
import { FriendRow } from "./FriendRow";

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
  const [search, setSearch] = useState("");
  // The list's height before the search began (see the header).
  const [restingListHeight, setRestingListHeight] = useState(0);
  const keyboardHeight = useKeyboardHeight();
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
    if (!visible) return;
    setShowAll(false);
    setSearch("");
  }, [visible, target?.gameId, target?.periodKey]);

  const data = query.data;
  const withGame = data?.withGame ?? [];
  const withoutGame = data?.withoutGame ?? [];
  const nobody = !!data && withGame.length + withoutGame.length === 0;
  const searchShown = challengeMenuSearchShown(withGame.length + withoutGame.length);
  const matches = searchShown ? challengeMenuSearchRows(withGame, withoutGame, search) : null;
  const list = matches
    ? { rows: matches, hidden: 0 }
    : challengeMenuRows(withGame, withoutGame, showAll);
  const listMaxHeight = challengeListMaxHeight(height, keyboardHeight);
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
        <View style={styles.listBlock}>
          {searchShown ? <SearchField value={search} onChange={setSearch} /> : null}
          <ScrollView
            style={[
              styles.scroll,
              { maxHeight: listMaxHeight },
              matches ? { minHeight: Math.min(restingListHeight, listMaxHeight) } : null,
            ]}
            onLayout={(e) => {
              if (!matches) setRestingListHeight(e.nativeEvent.layout.height);
            }}
            contentContainerStyle={styles.list}
            // A hand tapped while the keyboard is up sends on the first tap.
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            testID="challenge-menu-list"
          >
            {list.rows.map(row)}
            {matches && matches.length === 0 ? (
              <Text
                tone="secondary"
                numberOfLines={2}
                style={styles.empty}
                testID="challenge-menu-no-match"
              >
                {challengeMenuNoMatch(search)}
              </Text>
            ) : null}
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
        </View>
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

/**
 * Room for the list: just over half the window, or with the keyboard up what
 * is left once the sheet's other parts (title, link row, field, Done, about
 * 380pt with the status bar) are placed above it, never under ~1.5 rows.
 */
function challengeListMaxHeight(windowHeight: number, keyboardHeight: number): number {
  const resting = Math.round(windowHeight * 0.55);
  if (keyboardHeight <= 0) return resting;
  return Math.min(resting, Math.max(88, windowHeight - keyboardHeight - 380));
}

/** The software keyboard's height on iOS / Android; always 0 on web. */
function useKeyboardHeight(): number {
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", (e) =>
      setKeyboardHeight(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () =>
      setKeyboardHeight(0),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return keyboardHeight;
}

/**
 * A quiet inset field: a filled pill with the magnifier and a placeholder,
 * no border until focused (then the one pink focus color), and a clear
 * button once there is text.
 */
function SearchField({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.search, focused && styles.searchFocused]}>
      <PixelIcon name="search" size={16} color={focused ? tokens.neon.pink : tokens.text.muted} />
      <TextInput
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder="Search friends"
        placeholderTextColor={tokens.text.muted}
        accessibilityLabel="Search friends"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="search"
        clearButtonMode="never"
        style={styles.searchInput}
        testID="challenge-menu-search"
      />
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => onChange("")}
          hitSlop={8}
          style={styles.searchClear}
          testID="challenge-menu-search-clear"
        >
          <PixelIcon name="close" size={16} color={tokens.text.secondary} />
        </Pressable>
      ) : null}
    </View>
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
    <FriendRow
      person={{
        userId: candidate.id,
        displayName: candidate.displayName,
        avatarVersion: candidate.avatarVersion,
      }}
      accessibilityLabel={sent ? `Challenge sent to ${name}` : `Challenge ${name}`}
      busy={state === "sending"}
      onPress={onPress}
      disabled={sent || state === "sending"}
      testID={`challenge-menu-row-${candidate.id}`}
      action={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={sent ? `Challenge sent to ${name}` : `Challenge ${name}`}
          aria-disabled={sent || state === "sending"}
          aria-busy={state === "sending"}
          disabled={sent || state === "sending"}
          onPress={onPress}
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
        </Pressable>
      }
    />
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
  listBlock: { gap: tokens.space.sm },
  search: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    paddingLeft: tokens.space.md,
    paddingRight: tokens.space.xs,
    borderRadius: tokens.radius.md,
    borderWidth: 1,
    borderColor: "transparent",
    backgroundColor: tokens.bg.canvas,
  },
  searchFocused: { borderColor: tokens.neon.pink },
  searchInput: {
    ...bodyType(),
    flex: 1,
    minWidth: 0,
    paddingVertical: tokens.space.sm,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    // The pill's own border is the focus ring; the browser's would box it.
    outlineStyle: "solid",
    outlineWidth: 0,
  },
  searchClear: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  // The rows' press fill bleeds past the text column; the scroll view makes
  // room for it so nothing overflows sideways.
  scroll: { marginHorizontal: -tokens.space.sm },
  list: { paddingHorizontal: tokens.space.sm },
  // The border stays (transparent) once sent, so the hand does not move.
  hand: {
    width: 48,
    height: 44,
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
