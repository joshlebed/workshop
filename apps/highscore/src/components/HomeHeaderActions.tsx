// Pokes v2 home header, right-hand cluster (docs/highscore-pokes-v2.md, "Home
// header and the You page"): calendar, inbox, avatar. The avatar stays at the
// far right, where it has always been. It opens the You
// page and carries the pending friend-request badge (it stays until each one
// is accepted or declined there); the inbox shows the unread count the games
// list already carries (`inboxUnread`), so the badge costs no request.
// Everyone else still gets `HomeAccountButtons` plus the copy button.
//
// Native has no poll and react-query's focus refetch is not wired to
// `AppState` here, so both badges re-read when the app comes back from the
// background (`useOnForeground`): today's games list (`inboxUnread`) and the
// friend requests.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchFriendRequests } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import { type Href, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { badgeLabel, inboxButtonLabel, profileButtonLabel } from "../games/lib/inbox";
import { useToday } from "../games/state/viewDay";
import { useAuth } from "../hooks/useAuth";
import { useOnForeground } from "../hooks/useOnForeground";
import { Avatar, bodyType, homeHeaderIcon, PixelIcon, Text, tokens } from "../theme";

/** The cluster's narrowest width: the avatar at 32, the inbox and calendar at 28. */
export function homeHeaderActionsMinWidth(withCalendar: boolean): number {
  return 32 + (withCalendar ? 2 : 1) * homeHeaderIcon.minWidth;
}

export function HomeHeaderActions({
  inboxUnread,
  calendar,
}: {
  /** `GamesResponse.inboxUnread`; absent from an older server or before the list loads. */
  inboxUnread: number | undefined;
  /** The day picker, or null on an empty home (as today). */
  calendar: ReactNode;
}) {
  const { token, user } = useAuth();
  const router = useRouter();
  const livePoll = useLivePollingInterval();
  const requestsQuery = useQuery({
    queryKey: queryKeys.friends.requests,
    queryFn: () => fetchFriendRequests(token),
    enabled: !!token,
    refetchInterval: livePoll,
  });
  const queryClient = useQueryClient();
  const today = useToday();
  useOnForeground(() => {
    void queryClient.refetchQueries({ queryKey: queryKeys.games.mine(today), type: "active" });
    void queryClient.refetchQueries({ queryKey: queryKeys.friends.requests, type: "active" });
  }, !!token);
  const pending = requestsQuery.data?.inbound.length ?? 0;
  const requestBadge = badgeLabel(pending);
  const inboxBadge = badgeLabel(inboxUnread);

  return (
    <>
      {calendar}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={inboxButtonLabel(inboxUnread)}
        onPress={() => router.push("/inbox" as Href)}
        testID="home-inbox"
        hitSlop={6}
        style={({ pressed, hovered }) => [styles.btn, (pressed || hovered) && styles.btnHover]}
      >
        <View style={styles.glyph}>
          <PixelIcon name="inbox" size={24} color={tokens.text.secondary} />
          {inboxBadge ? (
            <View style={[styles.badge, styles.iconBadge]} testID="home-inbox-badge">
              <Text style={styles.badgeText}>{inboxBadge}</Text>
            </View>
          ) : null}
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={profileButtonLabel(pending)}
        onPress={() => router.push("/profile")}
        testID="profile-menu-trigger"
        hitSlop={6}
        style={({ pressed, hovered }) => [
          styles.btn,
          styles.avatarBtn,
          (pressed || hovered) && styles.btnHover,
        ]}
      >
        <View style={styles.glyph}>
          <Avatar
            name={user?.displayName ?? user?.email ?? null}
            imageUrl={user?.avatarUrl ?? null}
            size="md"
          />
          {requestBadge ? (
            <View style={[styles.badge, styles.avatarBadge]} testID="home-requests-badge">
              <Text style={styles.badgeText}>{requestBadge}</Text>
            </View>
          ) : null}
        </View>
      </Pressable>
    </>
  );
}

/** The row the glyphs are centred in. */
const HEADER_ROW = homeHeaderIcon.height;
/** How far a badge reaches past its glyph's right edge. */
const BADGE_OVERHANG = 8;

const styles = StyleSheet.create({
  btn: { ...homeHeaderIcon, borderRadius: 0 },
  // The avatar is 32px, so its button never squeezes below that.
  avatarBtn: { minWidth: 32 },
  btnHover: { backgroundColor: tokens.bg.elevated },
  // The badge hangs off its glyph (the 24 inbox icon, the 32 avatar), never
  // the button, so both sit at the same height: their tops at the top of the
  // 40pt row (the icon starts 8 down, the avatar 4), and both reach 8pt past
  // their glyph's right edge.
  glyph: { position: "relative" },
  // Same badge as the old friends icon: a pink count with a canvas ring.
  badge: {
    position: "absolute",
    right: -BADGE_OVERHANG,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 3,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.neon.pink,
    borderWidth: 2,
    borderColor: tokens.bg.canvas,
  },
  iconBadge: { top: -(HEADER_ROW - 24) / 2 },
  avatarBadge: { top: -(HEADER_ROW - 32) / 2 },
  badgeText: { ...bodyType("bold"), fontSize: 9, lineHeight: 11, color: tokens.text.onAccent },
});
