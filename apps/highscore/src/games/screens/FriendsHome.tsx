import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import {
  acceptFriendRequestFrom,
  createFriendInvite,
  fetchFriendRequests,
  fetchFriends,
  fetchMutuals,
  removeFriendRequest,
  resetFriendInvite,
} from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type { MutualSummary } from "@workshop/shared/friends";
import { confirm, haptics } from "@workshop/ui";
import { type Href, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FeedbackButton, feedbackButtonInset } from "../../feedback/FeedbackButton";
import { usePokesV2 } from "../../lib/pokesV2";
import {
  Button,
  bodyType,
  EmptyState,
  PixelIcon,
  Screen,
  sectionLabelType,
  Text,
  tokens,
  useToast,
} from "../../theme";
import { FriendList } from "../components/FriendList";
import { FriendAction, FriendRow } from "../components/FriendRow";
import { useOpenProfile } from "../hooks/useOpenProfile";
import { goBack } from "../lib/navigation";
import { shareOrCopyLink } from "../lib/share";
import { useGamesRuntime } from "../runtime";

/**
 * Friends screen (G2b, issue #286; directed requests + mutuals added with the
 * social-features pass) — behind the Games surface flag. Reachable from the
 * Games header and the profile/settings sheet.
 *
 * Three sections: pending inbound requests (accept/deny inline), my friends,
 * and "people you may know" (friends of friends, most-connected first, with a
 * one-tap request button). Every person card opens `/friends/:userId`. The
 * share-link invite stays the universal add path for people outside the graph.
 */

/** "1 mutual friend · Alice" / "2 mutual friends · Alice & Bob" / "+N". */
export function mutualLine(m: MutualSummary): string {
  const names = m.mutualFriends.map((f) => f.displayName?.trim() || "Someone");
  const count = m.mutualCount === 1 ? "1 mutual friend" : `${m.mutualCount} mutual friends`;
  if (names.length === 0) return count;
  if (names.length === 1) return `${count} · ${names[0]}`;
  if (names.length === 2) return `${count} · ${names[0]} & ${names[1]}`;
  return `${count} · ${names[0]}, ${names[1]} +${names.length - 2}`;
}

export default function FriendsScreen() {
  const { token, routes } = useGamesRuntime();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const livePoll = useLivePollingInterval();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // Pokes v2: friends come from challenge links, so the invite card and the
  // requests section (now on the You page) are gone. Everyone else: as before.
  const pokesV2 = usePokesV2();
  // The last row scrolls clear of the floating Feedback button.
  const feedbackInset = Math.max(feedbackButtonInset(insets.bottom), tokens.space.xxl);

  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [answeringIds, setAnsweringIds] = useState<string[]>([]);

  const enabled = !!token;
  const friendsQuery = useQuery({
    queryKey: queryKeys.friends.all,
    queryFn: () => fetchFriends(token),
    enabled,
    refetchInterval: livePoll,
  });
  const requestsQuery = useQuery({
    queryKey: queryKeys.friends.requests,
    queryFn: () => fetchFriendRequests(token),
    enabled,
    refetchInterval: livePoll,
  });
  const mutualsQuery = useQuery({
    queryKey: queryKeys.friends.mutuals,
    queryFn: () => fetchMutuals(token),
    enabled,
  });
  const friends = friendsQuery.data?.friends ?? [];
  const inbound = requestsQuery.data?.inbound ?? [];
  // Inbound requesters surface in the Requests section — don't repeat them
  // below as suggestions.
  const inboundIds = new Set(inbound.map((r) => r.userId));
  const mutuals = (mutualsQuery.data?.mutuals ?? []).filter((m) => !inboundIds.has(m.userId));

  const inviteMutation = useMutation({
    mutationFn: () => createFriendInvite(token),
    onSuccess: async (data) => {
      haptics.medium();
      setInviteUrl(data.url);
      const result = await shareOrCopyLink(data.url);
      if (result === "copied") {
        showToast({ message: "Invite link copied", tone: "success" });
      } else if (result === "failed") {
        showToast({ message: "Couldn't copy — copy the link below manually.", tone: "danger" });
      }
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't create an invite link."), tone: "danger" });
    },
  });

  const resetMutation = useMutation({
    mutationFn: () => resetFriendInvite(token),
    onSuccess: async (data) => {
      haptics.medium();
      setInviteUrl(data.url);
      const result = await shareOrCopyLink(data.url);
      if (result === "copied") {
        showToast({ message: "New link copied — the old one no longer works", tone: "success" });
      } else if (result === "failed") {
        showToast({
          message: "New link created — copy it below. The old one no longer works.",
          tone: "danger",
        });
      } else {
        showToast({ message: "New link created — the old one no longer works", tone: "success" });
      }
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't reset the invite link."), tone: "danger" });
    },
  });

  const onReset = async () => {
    const ok = await confirm({
      title: "Reset invite link?",
      message:
        "Your current link will stop working. Anyone you've already shared it with won't be able to use it.",
      confirmLabel: "Reset link",
      destructive: true,
    });
    if (ok) resetMutation.mutate();
  };

  const acceptRequestMutation = useMutation({
    mutationFn: (userId: string) => {
      setAnsweringIds((ids) => [...ids, userId]);
      return acceptFriendRequestFrom(userId, token);
    },
    onSuccess: async (data) => {
      haptics.medium();
      showToast({
        message: `You're now friends with ${data.friend.displayName?.trim() || "them"}!`,
        tone: "success",
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.friends.all }),
        queryClient.invalidateQueries({ queryKey: ["games"] }),
      ]);
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't accept that request."), tone: "danger" });
    },
    onSettled: (_data, _err, userId) => {
      setAnsweringIds((ids) => ids.filter((id) => id !== userId));
    },
  });

  const denyRequestMutation = useMutation({
    mutationFn: (userId: string) => {
      setAnsweringIds((ids) => [...ids, userId]);
      return removeFriendRequest(userId, token);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.friends.all });
    },
    onError: (e) => {
      showToast({ message: errorMessage(e, "Couldn't decline that request."), tone: "danger" });
    },
    onSettled: (_data, _err, userId) => {
      setAnsweringIds((ids) => ids.filter((id) => id !== userId));
    },
  });

  const onCopy = async () => {
    if (!inviteUrl) return;
    const ok = await shareOrCopyLink(inviteUrl);
    if (ok === "copied") showToast({ message: "Invite link copied", tone: "success" });
  };

  const openProfile = useOpenProfile();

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

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: feedbackInset }]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Invite — the share-link path for people outside the graph. */}
        {pokesV2 ? null : (
          <View style={styles.inviteCard}>
            <Text variant="heading" style={styles.inviteTitle}>
              Add a friend
            </Text>
            <Text variant="caption" tone="muted">
              {Platform.OS === "web"
                ? "Generate a link and send it however you like. Whoever opens it and taps Accept becomes your friend."
                : "Generate a link and share it. Whoever opens it and taps Accept becomes your friend."}
            </Text>
            <Button
              label={Platform.OS === "web" ? "Create invite link" : "Invite a friend"}
              onPress={() => inviteMutation.mutate()}
              loading={inviteMutation.isPending}
              disabled={inviteMutation.isPending}
              testID="friends-invite-button"
            />
            {inviteUrl ? (
              <>
                <View style={styles.inviteUrlRow}>
                  <View style={styles.inviteUrlField}>
                    <Text
                      variant="caption"
                      tone="secondary"
                      numberOfLines={1}
                      testID="friends-invite-url"
                    >
                      {inviteUrl}
                    </Text>
                  </View>
                  <Button
                    label="Copy"
                    variant="secondary"
                    size="md"
                    onPress={onCopy}
                    testID="friends-invite-copy"
                  />
                </View>
                <View style={styles.resetRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Reset invite link"
                    onPress={onReset}
                    disabled={resetMutation.isPending}
                    testID="friends-invite-reset"
                    hitSlop={8}
                    style={({ pressed }) => [pressed && styles.resetPressed]}
                  >
                    <Text variant="caption" tone="muted" style={styles.resetLabel}>
                      {resetMutation.isPending ? "Resetting…" : "Reset link"}
                    </Text>
                  </Pressable>
                  <Text variant="caption" tone="muted">
                    Makes the current link stop working.
                  </Text>
                </View>
              </>
            ) : null}
          </View>
        )}

        {/* Pending inbound requests (pokes v2: on the You page instead). */}
        {!pokesV2 && inbound.length > 0 ? (
          <View style={styles.list} testID="friend-requests-section">
            <Text style={styles.listLabel}>
              {inbound.length === 1 ? "1 friend request" : `${inbound.length} friend requests`}
            </Text>
            {inbound.map((request) => {
              const answering = answeringIds.includes(request.userId);
              return (
                <FriendRow
                  key={request.userId}
                  person={request}
                  subtitle="Wants to be friends"
                  onPress={() => openProfile(request.userId)}
                  testID={`friend-request-row-${request.userId}`}
                  action={
                    <>
                      <FriendAction
                        label="Accept"
                        busy={answering}
                        accessibilityLabel={`Accept ${request.displayName?.trim() || "request"}`}
                        onPress={() => acceptRequestMutation.mutate(request.userId)}
                        testID={`friend-request-accept-${request.userId}`}
                      />
                      <FriendAction
                        label="Decline"
                        quiet
                        disabled={answering}
                        accessibilityLabel={`Decline ${request.displayName?.trim() || "request"}`}
                        onPress={() => denyRequestMutation.mutate(request.userId)}
                        testID={`friend-request-deny-${request.userId}`}
                      />
                    </>
                  }
                />
              );
            })}
          </View>
        ) : null}

        {/* Friends list. */}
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
                <Button label="Retry" variant="secondary" onPress={() => friendsQuery.refetch()} />
              }
            />
          </View>
        ) : friends.length === 0 ? (
          <View style={styles.center}>
            {pokesV2 ? (
              <EmptyState
                title="No friends yet"
                description="Friends come from challenge links. Open one of your games and challenge someone to play it with you."
                action={
                  <Button
                    label="Go to your games"
                    variant="secondary"
                    onPress={() => router.navigate(routes.home as Href)}
                    testID="friends-empty-games"
                  />
                }
              />
            ) : (
              <EmptyState
                title="No friends yet"
                description="Share an invite link to start comparing daily scores with friends."
              />
            )}
          </View>
        ) : (
          <View style={styles.list}>
            <Text style={styles.listLabel}>
              {friends.length === 1 ? "1 friend" : `${friends.length} friends`}
            </Text>
            <FriendList people={friends} allowRequests={false} testID="friends-list" />
          </View>
        )}

        {/* People you may know — friends of friends, most-connected first. */}
        {mutuals.length > 0 ? (
          <View style={styles.list} testID="friend-mutuals-section">
            <Text style={styles.listLabel}>People you may know</Text>
            <FriendList people={mutuals} subtitle={mutualLine} testID="friend-mutuals" />
          </View>
        ) : null}
      </ScrollView>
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
    gap: tokens.space.xl,
  },
  inviteCard: {
    gap: tokens.space.md,
    padding: tokens.space.lg,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  inviteTitle: { letterSpacing: -0.2 },
  inviteUrlRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
  },
  inviteUrlField: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.sm,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.elevated,
  },
  resetRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: tokens.space.sm,
  },
  resetPressed: { opacity: 0.6 },
  resetLabel: {
    ...bodyType("semibold"),
    color: tokens.status.danger,
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: tokens.space.xl,
  },
  list: { gap: tokens.space.sm },
  // Same section-label style as the You page (theme `sectionLabelType`).
  listLabel: { ...sectionLabelType(), color: tokens.text.secondary },
});
