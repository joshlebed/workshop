// Pokes v2 inbox (`/inbox`, docs/highscore-pokes-v2.md, "Inbox"): what other
// people did to you in the last `INBOX_DAYS`, newest first. Pokes, challenges
// (kept once played, marked Played, with both scores), accepted friend
// requests, and people who joined through your challenge link (with Remove
// one tap away). Opening the screen marks the inbox opened, which clears the
// home badge; rows that arrived since the previous open sit under "New".
//
// Ruled, unboxed rows in the friend profile's style. Copy and grouping are
// in `lib/inbox.ts` (tested).

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { unfriend } from "@workshop/api-client/friends";
import { queryKeys } from "@workshop/api-client/queryKeys";
import {
  formatScoreValue,
  type GamesResponse,
  type InboxItem,
  type InboxNudgeItem,
  type InboxResponse,
  type InboxScore,
} from "@workshop/shared/games";
import { confirm, formatRelative, haptics } from "@workshop/ui";
import { type Href, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fetchInbox, inboxQueryKey, markInboxOpened } from "../../api/inbox";
import {
  Avatar,
  Button,
  bodyType,
  EmptyState,
  PixelIcon,
  type PixelIconName,
  PullToRefresh,
  Screen,
  scoreType,
  sectionLabelType,
  shareTextType,
  Text,
  tokens,
  uiType,
  useToast,
} from "../../theme";
import { useOpenProfile } from "../hooks/useOpenProfile";
import {
  groupInbox,
  inboxCopy,
  inboxCopyText,
  inboxKindLabel,
  inboxName,
  inboxRowTarget,
  isPlayedChallenge,
} from "../lib/inbox";
import { goBack } from "../lib/navigation";
import { summarizeGameScoreBody } from "../lib/scoresSummary";
import { useGamesRuntime } from "../runtime";

export default function InboxScreen() {
  const { token, routes } = useGamesRuntime();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const openProfile = useOpenProfile();
  const insets = useSafeAreaInsets();
  const [removingIds, setRemovingIds] = useState<string[]>([]);

  const inboxQuery = useQuery({
    queryKey: inboxQueryKey,
    queryFn: () => fetchInbox(token),
    enabled: !!token,
  });

  // The open stamp as it was when this screen opened. The screen marks the
  // inbox opened as soon as fresh rows are in, and must keep showing what was
  // new until the player leaves. `undefined` = not taken yet.
  const [openedAtOnEntry, setOpenedAtOnEntry] = useState<string | null | undefined>(undefined);
  const markedRef = useRef(false);
  useEffect(() => {
    // Only a read made for this visit counts: a cached one predates the
    // last open and would mark rows read that the player has not seen.
    if (markedRef.current || !inboxQuery.isFetchedAfterMount || !inboxQuery.data) return;
    markedRef.current = true;
    setOpenedAtOnEntry(inboxQuery.data.openedAt);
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
  const sections = data
    ? groupInbox(data.items, openedAtOnEntry !== undefined ? openedAtOnEntry : data.openedAt)
    : [];

  const onOpen = (item: InboxItem) => {
    const target = inboxRowTarget(item);
    if (target.kind === "game") {
      router.push(routes.game(target.gameId, target.periodKey) as Href);
    } else {
      openProfile(target.userId);
    }
  };

  const onRemove = async (item: InboxItem) => {
    const name = inboxName(item.user);
    const ok = await confirm({
      title: `Remove ${name}?`,
      message: "You'll stop seeing each other's scores. Past scores stay put.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    const userId = item.user.id;
    setRemovingIds((ids) => [...ids, userId]);
    try {
      await unfriend(userId, token);
      haptics.medium();
      // Every row from someone who is no longer a friend drops off the
      // server's inbox; drop them here now instead of waiting for a read.
      queryClient.setQueryData<InboxResponse>(inboxQueryKey, (d) =>
        d ? { ...d, items: d.items.filter((i) => i.user.id !== userId) } : d,
      );
      showToast({ message: `Removed ${name}`, tone: "success" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.friends.all }),
        queryClient.invalidateQueries({ queryKey: ["games"] }),
        queryClient.invalidateQueries({ queryKey: inboxQueryKey }),
      ]);
    } catch (e) {
      showToast({ message: errorMessage(e, "Couldn't remove that friend."), tone: "danger" });
    } finally {
      setRemovingIds((ids) => ids.filter((id) => id !== userId));
    }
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
      ) : sections.length === 0 ? (
        <View style={styles.center} testID="inbox-empty">
          <EmptyState
            title="Nothing yet"
            description="When a friend pokes you, challenges you to a game, or accepts your friend request, it shows up here."
          />
        </View>
      ) : (
        <PullToRefresh
          refreshing={inboxQuery.isRefetching}
          onRefresh={() => void inboxQuery.refetch()}
        >
          <ScrollView
            contentContainerStyle={[
              styles.body,
              { paddingBottom: tokens.space.xxl + insets.bottom },
            ]}
            testID="inbox-list"
          >
            {sections.map((section) => (
              <View key={section.key} style={styles.group} testID={`inbox-section-${section.key}`}>
                <Text style={[styles.sectionLabel, section.key === "new" && styles.newLabel]}>
                  {section.title}
                </Text>
                <View>
                  {section.items.map((item) => (
                    <InboxRow
                      key={item.id}
                      item={item}
                      onPress={() => onOpen(item)}
                      onRemove={item.kind === "link_joined" ? () => void onRemove(item) : null}
                      removing={removingIds.includes(item.user.id)}
                    />
                  ))}
                </View>
              </View>
            ))}
          </ScrollView>
        </PullToRefresh>
      )}
    </Screen>
  );
}

const KIND_ICON: Record<InboxItem["kind"], PixelIconName> = {
  poke: "poke",
  challenge: "target",
  friend_accepted: "user",
  link_joined: "link",
};

function InboxRow({
  item,
  onPress,
  onRemove,
  removing,
}: {
  item: InboxItem;
  onPress: () => void;
  onRemove: (() => void) | null;
  removing: boolean;
}) {
  const played = isPlayedChallenge(item);
  // A challenge waiting on you is the one row lit in the spotlight yellow; a
  // poke stays grey with its hand. Once played, the challenge goes quiet.
  const live = item.kind === "challenge" && !played;
  const kindColor = live ? tokens.neon.yellow : tokens.text.secondary;
  const sentence = inboxCopyText(item);

  // Remove sits beside the row's button, not inside it: on web a button
  // inside a button is invalid HTML.
  return (
    <View style={styles.row} testID={`inbox-row-${item.id}`}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${sentence}${played ? ". Played" : ""}`}
        testID={`inbox-open-${item.id}`}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          styles.rowMain,
          (pressed || hovered) && styles.rowHover,
        ]}
      >
        <Avatar
          name={item.user.displayName}
          imageUrl={userAvatarImageUrl(item.user.id, item.user.avatarVersion)}
          size="md"
        />
        <View style={styles.rowBody}>
          <View style={styles.kindLine}>
            <PixelIcon name={KIND_ICON[item.kind]} size={16} color={kindColor} />
            <Text style={[styles.kindLabel, { color: kindColor }]} testID={`inbox-kind-${item.id}`}>
              {inboxKindLabel(item)}
            </Text>
            {played ? (
              <Text style={[styles.kindLabel, styles.played]} testID={`inbox-played-${item.id}`}>
                Played
              </Text>
            ) : null}
            <Text style={styles.time}>{formatRelative(item.at)}</Text>
          </View>
          <Text style={styles.sentence}>
            {inboxCopy(item).map((run, i) => (
              <Text
                // biome-ignore lint/suspicious/noArrayIndexKey: runs are positional and static
                key={i}
                style={run.strong ? styles.sentenceStrong : null}
              >
                {run.text}
              </Text>
            ))}
          </Text>
          {item.kind === "challenge" ? <ChallengeScores item={item} played={played} /> : null}
        </View>
        {onRemove ? null : (
          <PixelIcon name="chevron-right" size={16} color={tokens.text.secondary} />
        )}
      </Pressable>
      {onRemove ? (
        removing ? (
          <ActivityIndicator size="small" color={tokens.accent.default} />
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${inboxName(item.user)}`}
            onPress={onRemove}
            testID={`inbox-remove-${item.id}`}
            hitSlop={8}
            style={({ pressed }) => [styles.removeBtn, pressed && styles.removeBtnPressed]}
          >
            <Text variant="label" style={styles.removeLabel}>
              Remove
            </Text>
          </Pressable>
        )
      ) : null}
    </View>
  );
}

/** The challenger's score (the one to beat), and once played, yours under it. */
function ChallengeScores({ item, played }: { item: InboxNudgeItem; played: boolean }) {
  if (!item.senderScore && !item.viewerScore) return null;
  // First name only, so the score column lines up on a phone.
  const them = inboxName(item.user).split(/\s+/)[0] ?? inboxName(item.user);
  return (
    <View style={styles.scores} testID={`inbox-scores-${item.id}`}>
      {item.senderScore ? (
        <ScoreLine
          label={them}
          item={item}
          score={item.senderScore}
          testID={`inbox-sender-${item.id}`}
        />
      ) : null}
      {played && item.viewerScore ? (
        <ScoreLine
          label="You"
          item={item}
          score={item.viewerScore}
          testID={`inbox-viewer-${item.id}`}
        />
      ) : null}
    </View>
  );
}

/** One score, shaped like a standings row: share text, then the boxed number. */
function ScoreLine({
  label,
  item,
  score,
  testID,
}: {
  label: string;
  item: InboxNudgeItem;
  score: InboxScore;
  testID: string;
}) {
  const body = summarizeGameScoreBody({ title: item.game.title, url: null }, score);
  const value =
    score.scoreValue != null && Number.isFinite(score.scoreValue) ? score.scoreValue : null;
  return (
    <View style={styles.scoreLine} testID={testID}>
      <Text style={styles.scoreWho} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.scoreBody, body ? null : styles.scoreBodyMuted]} numberOfLines={3}>
        {body ?? "Played"}
      </Text>
      {value !== null ? (
        <View style={styles.scoreBox}>
          <Text style={styles.scoreBoxText}>{formatScoreValue(value, item.game.scoreUnit)}</Text>
        </View>
      ) : null}
    </View>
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
  body: {
    paddingHorizontal: tokens.space.xl,
    paddingTop: tokens.space.sm,
    gap: tokens.space.xl,
  },
  group: { gap: tokens.space.xs },
  sectionLabel: { ...sectionLabelType(), color: tokens.text.secondary },
  // "New" is a today-style marker: the spotlight, not a control.
  newLabel: { color: tokens.neon.yellow },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    marginHorizontal: -tokens.space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tokens.border.default,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    minHeight: 64,
    paddingVertical: tokens.space.md,
    paddingHorizontal: tokens.space.sm,
  },
  rowHover: { backgroundColor: tokens.bg.surface },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  kindLine: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs },
  kindLabel: { ...uiType(8) },
  played: { color: tokens.neon.chartreuse, marginLeft: tokens.space.xs },
  time: {
    ...bodyType(),
    marginLeft: "auto",
    fontSize: tokens.font.size.xs,
    lineHeight: 16,
    color: tokens.text.secondary,
  },
  sentence: {
    ...bodyType(),
    fontSize: tokens.font.size.md,
    lineHeight: 21,
    color: tokens.text.secondary,
  },
  sentenceStrong: { ...bodyType("semibold"), color: tokens.text.primary },
  scores: { gap: tokens.space.xs, paddingTop: tokens.space.xs },
  scoreLine: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  scoreWho: {
    ...bodyType("medium"),
    width: 44,
    fontSize: tokens.font.size.xs,
    lineHeight: 16,
    color: tokens.text.secondary,
  },
  scoreBody: {
    flex: 1,
    minWidth: 0,
    color: tokens.text.secondary,
    ...shareTextType(tokens.font.size.xs),
  },
  scoreBodyMuted: { fontStyle: "italic" },
  // Same box as a standings row's number.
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
  removeBtn: {
    marginRight: tokens.space.xs,
    paddingHorizontal: tokens.space.sm,
    paddingVertical: 6,
    borderRadius: tokens.radius.sm,
  },
  removeBtnPressed: { backgroundColor: `${tokens.status.danger}1A` },
  removeLabel: { ...bodyType("semibold"), color: tokens.status.danger },
});
