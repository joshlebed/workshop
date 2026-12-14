import { useQuery } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { fetchMutuals } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import type { MutualSummary } from "@workshop/shared/friends";
import { type Href, useRouter } from "expo-router";
import { useMemo } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FeedbackButton, feedbackButtonInset } from "../../feedback/FeedbackButton";
import { Button, EmptyState, PixelIcon, Screen, sectionLabelType, Text, tokens } from "../../theme";
import { useFriendRows } from "../components/FriendList";
import { FriendRow } from "../components/FriendRow";
import { InviteFriends } from "../components/InviteFriends";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { useSeenRows } from "../hooks/useSeenRows";
import { type FriendsScreenRow, friendsScreenRows } from "../lib/friendsScreen";
import { goBack } from "../lib/navigation";
import { useGamesRuntime } from "../runtime";

/**
 * Friends screen (`/friends`), reached from the friend count on the Profile
 * page. "Invite friends" (copies a personal invite link) on top, then my
 * friends and "people you may know" (friends of friends, most-connected
 * first, with a one-tap request button). Every person card opens
 * `/friends/:userId`. Incoming requests are answered on the Profile page.
 *
 * One virtualized `FlatList` (rows from `friendsScreenRows`), and a row's
 * picture loads only once the row has been on screen (`useSeenRows`); rows
 * whose `avatarVersion` is null never fetch one. Rendering every row with a
 * bare avatar URL fired 80 picture requests on open, 63 of them 404s.
 */

/** "1 mutual friend · Alice" / "2 mutual friends · Alice & Bob" / "+N". */
function mutualLine(m: MutualSummary): string {
  const names = m.mutualFriends.map((f) => f.displayName?.trim() || "Someone");
  const count = m.mutualCount === 1 ? "1 mutual friend" : `${m.mutualCount} mutual friends`;
  if (names.length === 0) return count;
  if (names.length === 1) return `${count} · ${names[0]}`;
  if (names.length === 2) return `${count} · ${names[0]} & ${names[1]}`;
  return `${count} · ${names[0]}, ${names[1]} +${names.length - 2}`;
}

export default function FriendsScreen() {
  const { token, routes } = useGamesRuntime();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // The last row scrolls clear of the floating Feedback button.
  const feedbackInset = Math.max(feedbackButtonInset(insets.bottom), tokens.space.xxl);

  const enabled = !!token;
  const {
    friendsQuery,
    requestsQuery,
    renderRow: renderMutual,
    retryNotice,
  } = useFriendRows<MutualSummary>();
  const mutualsQuery = useQuery({
    queryKey: queryKeys.friends.mutuals,
    queryFn: () => fetchMutuals(token),
    enabled,
  });
  const { seen, onViewableItemsChanged, viewabilityConfig } = useSeenRows();
  const showRequestsNotice = retryNotice !== null;
  const rows = useMemo(
    () =>
      friendsScreenRows({
        inbound: requestsQuery.data?.inbound ?? [],
        friends: friendsQuery.data?.friends ?? [],
        friendsSettled: friendsQuery.isSuccess,
        mutuals: mutualsQuery.data?.mutuals ?? [],
        showRequestsNotice,
      }),
    [
      requestsQuery.data,
      friendsQuery.data,
      friendsQuery.isSuccess,
      mutualsQuery.data,
      showRequestsNotice,
    ],
  );

  const openProfile = useOpenProfile();

  const renderRow = (row: FriendsScreenRow) => {
    switch (row.kind) {
      case "label":
        return (
          <Text style={[styles.listLabel, styles.sectionLabel]} testID={row.testID}>
            {row.text}
          </Text>
        );
      case "friend":
        return (
          <FriendRow
            person={row.person}
            loadImage={seen.has(row.key)}
            onPress={() => openProfile(row.person.userId)}
            testID={`friends-list-${row.person.userId}`}
          />
        );
      case "mutual":
        return renderMutual(row.person, {
          subtitle: mutualLine(row.person),
          testIDPrefix: "friend-mutuals",
          loadImage: seen.has(row.key),
        });
      case "requestsNotice":
        return retryNotice;
      case "friendsState":
        return (
          <View style={styles.sectionLabel}>
            {friendsQuery.isPending ? (
              <View style={styles.center}>
                <ActivityIndicator color={tokens.accent.default} />
              </View>
            ) : friendsQuery.isError ? (
              <View style={styles.center}>
                <EmptyState
                  title="Couldn't load friends"
                  description={errorMessage(friendsQuery.error)}
                  action={
                    <Button
                      label="Retry"
                      variant="secondary"
                      onPress={() => friendsQuery.refetch()}
                    />
                  }
                />
              </View>
            ) : (
              <View style={styles.center}>
                <EmptyState
                  title="No friends yet"
                  description="Copy your invite link above and send it to a friend."
                  action={
                    <Button
                      label="Go to your games"
                      variant="secondary"
                      onPress={() => router.navigate(routes.home as Href)}
                      testID="friends-empty-games"
                    />
                  }
                />
              </View>
            )}
          </View>
        );
    }
  };

  return (
    <Screen testID="friends-screen">
      <View style={styles.headerNav}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => goBack(routes.home)}
          testID="friends-back"
          hitSlop={10}
          style={({ pressed }) => [styles.navButton, pressed && styles.navButtonPressed]}
        >
          <PixelIcon name="chevron-left" size={24} color={tokens.text.primary} />
        </Pressable>
        <Text variant="title">Friends</Text>
        <View style={styles.navButton} />
      </View>

      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        extraData={seen}
        renderItem={({ item }) => renderRow(item)}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        // About a screen of rows first; the rest mount as the list scrolls.
        initialNumToRender={16}
        maxToRenderPerBatch={10}
        windowSize={5}
        contentContainerStyle={[styles.body, { paddingBottom: feedbackInset }]}
        keyboardShouldPersistTaps="handled"
        testID="friends-scroll"
        ListHeaderComponent={
          <View>
            <InviteFriends />
          </View>
        }
      />
      <FeedbackButton />
    </Screen>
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
  body: {
    paddingHorizontal: tokens.space.xl,
    paddingBottom: tokens.space.xxl,
  },
  // Rows are separate list cells, so sections are spaced by their labels.
  sectionLabel: { paddingTop: tokens.space.xl, paddingBottom: tokens.space.sm },
  center: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: tokens.space.xl,
  },
  // Same section-label style as the You page (theme `sectionLabelType`).
  listLabel: { ...sectionLabelType(), color: tokens.text.secondary },
});
