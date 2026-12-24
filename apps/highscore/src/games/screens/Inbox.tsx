// The inbox (`/inbox`, apps/highscore/CLAUDE.md → "Home header, inbox"): what other
// people did to you in the last `INBOX_DAYS`, as one plain list, newest
// first: score replies, pokes, challenges, accepted friend requests, people who joined
// through your challenge link, and messages from the HighScore team (which
// open their thread on `/feedback`). Every row is the same compact shape: picture,
// headline (13, with how long ago at 12, muted, at its end), the kind's icon
// (the hand, a lightning bolt, a person, a link), the
// caret. No scores, no sections, no per-row state, no Remove (the profile has
// it). Opening the screen marks the inbox opened, which clears the home badge.
// Above the rows, on a visit that found a new poke or challenge, one quiet
// card may offer notifications (`components/PokeAlertsInvite.tsx`).
//
// Ruled, unboxed rows in the friend profile's style. Copy is in
// `lib/inbox.ts` (tested).

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import type { GamesResponse, InboxItem, InboxResponse } from "@workshop/shared/games";
import { formatRelative } from "@workshop/ui";
import { type Href, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fetchInbox, inboxQueryKey, markInboxOpened } from "../../api/inbox";
import { BrandIcon } from "../../components/BrandIcon";
import { feedbackThreadHref } from "../../feedback/threads";
import {
  Avatar,
  Button,
  bodyType,
  EmptyState,
  PixelIcon,
  PullToRefresh,
  Screen,
  Text,
  tokens,
} from "../../theme";
import { type GamePreview, gamePreviewKey } from "../api/gameDetail";
import { PokeAlertsInvite } from "../components/PokeAlertsInvite";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { localDateKey } from "../lib/gameDate";
import { inboxCopy, inboxKindIcon, inboxRowLabel, inboxRowTarget } from "../lib/inbox";
import { goBack } from "../lib/navigation";
import { hasUnseenNudge } from "../lib/pokeAlertsInvite";
import { inboxQueryOptions } from "../lib/pokesQueries";
import { useGamesRuntime } from "../runtime";

export default function InboxScreen() {
  const { token, routes } = useGamesRuntime();
  const router = useRouter();
  const queryClient = useQueryClient();
  const openProfile = useOpenProfile();
  const insets = useSafeAreaInsets();

  // A read on every visit, so a reopen inside the stale time still marks it opened.
  const inboxQuery = useQuery(
    inboxQueryOptions({
      queryKey: inboxQueryKey,
      queryFn: () => fetchInbox(token),
      enabled: !!token,
    }),
  );

  // The screen marks the inbox opened once fresh rows are in (the home badge
  // clears); nothing marks single rows.
  const markedRef = useRef(false);
  // Whether this visit found a poke or challenge the player had not seen:
  // read from the same fresh response, before `openedAt` moves. It is the one
  // moment the "turn on notifications" card may show (`PokeAlertsInvite`).
  const [unseenNudge, setUnseenNudge] = useState(false);
  useEffect(() => {
    // Only a read made for this visit counts: a cached one predates the
    // last open and would mark rows read that the player has not seen.
    if (markedRef.current || !inboxQuery.isFetchedAfterMount || !inboxQuery.data) return;
    markedRef.current = true;
    setUnseenNudge(hasUnseenNudge(inboxQuery.data.items, inboxQuery.data.openedAt));
    void markInboxOpened(token)
      .then(({ openedAt }) => {
        queryClient.setQueryData<InboxResponse>(inboxQueryKey, (d) =>
          d ? { ...d, openedAt, unreadCount: 0 } : d,
        );
        // The home badge reads `inboxUnread` off the games list; clear it
        // there now rather than on the next poll.
        queryClient.setQueriesData<GamesResponse>({ queryKey: ["games", "mine"] }, (d) =>
          d && d.inboxUnread !== undefined ? { ...d, inboxUnread: 0 } : d,
        );
      })
      .catch(() => {
        // Best effort: the badge stays until the next open. Nothing to tell.
      });
  }, [inboxQuery.isFetchedAfterMount, inboxQuery.data, queryClient, token]);

  const data = inboxQuery.data;
  const items = data?.items ?? [];

  const onOpen = (item: InboxItem) => {
    const target = inboxRowTarget(item, localDateKey());
    if (target.kind === "profile") {
      openProfile(target.userId);
      return;
    }
    if (target.kind === "thread") {
      router.push(feedbackThreadHref(target.threadId));
      return;
    }
    // The detail draws its header from this at once, before any read lands.
    if ("game" in item) {
      queryClient.setQueryData<GamePreview>(gamePreviewKey(item.game.id), {
        title: item.game.title,
        iconUrl: item.game.iconUrl,
      });
    }
    const board = routes.game(target.gameId, target.periodKey);
    router.push(
      (target.ownerId ? `${board}&replies=${encodeURIComponent(target.ownerId)}` : board) as Href,
    );
  };

  return (
    <Screen testID="inbox-screen">
      <View style={styles.headerNav}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => goBack(routes.home)}
          testID="inbox-back"
          hitSlop={10}
          style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
        >
          <PixelIcon name="chevron-left" size={24} color={tokens.text.primary} />
        </Pressable>
        <Text variant="title">Inbox</Text>
        <View style={styles.navButton} />
      </View>

      {inboxQuery.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={tokens.accent.default} />
        </View>
      ) : inboxQuery.isError && !data ? (
        <View style={styles.center} testID="inbox-error">
          <EmptyState
            title="Couldn't load your inbox"
            description={errorMessage(inboxQuery.error)}
            action={
              <Button label="Retry" variant="secondary" onPress={() => inboxQuery.refetch()} />
            }
          />
        </View>
      ) : items.length === 0 ? (
        <PullToRefresh onRefresh={() => inboxQuery.refetch()}>
          <ScrollView contentContainerStyle={styles.emptyScroll} testID="inbox-empty-scroll">
            <View style={styles.center} testID="inbox-empty">
              <EmptyState
                title="Your inbox is empty"
                description="Replies, pokes, challenges, friend updates and messages from HighScore show up here."
              />
            </View>
          </ScrollView>
        </PullToRefresh>
      ) : (
        <PullToRefresh onRefresh={() => inboxQuery.refetch()}>
          <ScrollView
            contentContainerStyle={[
              styles.body,
              { paddingBottom: tokens.space.xxl + insets.bottom },
            ]}
            testID="inbox-list"
          >
            <PokeAlertsInvite unseenNudge={unseenNudge} />
            {items.map((item) => (
              <InboxRow key={item.id} item={item} onPress={() => onOpen(item)} />
            ))}
          </ScrollView>
        </PullToRefresh>
      )}
    </Screen>
  );
}

function InboxRow({ item, onPress }: { item: InboxItem; onPress: () => void }) {
  const ago = formatRelative(item.at);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={inboxRowLabel(item, ago)}
      testID={`inbox-row-${item.id}`}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        (pressed || hovered) && styles.rowHover,
      ]}
    >
      {item.kind === "team_message" ? (
        <BrandIcon size={32} />
      ) : (
        <Avatar
          name={item.user.displayName}
          imageUrl={userAvatarImageUrl(item.user.id, item.user.avatarVersion)}
          size="md"
        />
      )}
      {/* The headline, then how long ago in the same line box: no extra height. */}
      <Text style={styles.headline} numberOfLines={2}>
        {inboxCopy(item).map((run, i) => (
          <Text
            // biome-ignore lint/suspicious/noArrayIndexKey: runs are positional and static
            key={i}
            style={run.strong ? styles.headlineStrong : null}
          >
            {run.text}
          </Text>
        ))}
        <Text style={styles.time} testID={`inbox-time-${item.id}`}>
          {`  ${ago}`}
        </Text>
      </Text>
      <View style={styles.kind} testID={`inbox-kind-${item.id}`}>
        <PixelIcon name={inboxKindIcon(item.kind)} size={16} color={tokens.text.secondary} />
      </View>
      <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  headerNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: tokens.space.sm,
    paddingTop: tokens.space.xl,
    paddingBottom: tokens.space.sm,
  },
  navButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.md,
  },
  navButtonPressed: { backgroundColor: tokens.bg.elevated },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: tokens.space.lg,
  },
  // The empty state stays centred while the scroll view gives it a pull.
  emptyScroll: { flexGrow: 1 },
  body: {
    paddingHorizontal: tokens.space.xl,
    paddingTop: tokens.space.sm,
  },
  // ~56pt with a one-line headline: a 32 avatar and 12 above and below.
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    minHeight: 56,
    paddingVertical: tokens.space.sm,
    paddingHorizontal: tokens.space.sm,
    marginHorizontal: -tokens.space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tokens.border.default,
  },
  rowHover: { backgroundColor: tokens.bg.surface },
  // One step below body (13): a two-line headline still fits a ~56pt row.
  headline: {
    ...bodyType(),
    flex: 1,
    minWidth: 0,
    fontSize: tokens.font.size.sm,
    lineHeight: 18,
    color: tokens.text.secondary,
  },
  headlineStrong: { ...bodyType("semibold"), color: tokens.text.primary },
  time: {
    ...bodyType(),
    fontSize: tokens.font.size.xs,
    color: tokens.text.muted,
  },
  kind: { width: 16, alignItems: "center" },
});
