// /feedback lists the player's conversations. A list tap, push or inbox link
// opens /feedback?thread=<id> to that conversation, including "direct".
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type { MyFeedbackResponse, MyFeedbackThread } from "@workshop/shared/feedback";
import { haptics } from "@workshop/ui";
import { goBack } from "@workshop/ui/navigation";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { type ReactNode, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fetchMyFeedback, myFeedbackQueryKey, sendPlayerReply } from "../api/feedback";
import { BrandIcon } from "../components/BrandIcon";
import { useAuth } from "../hooks/useAuth";
import {
  Button,
  bodyType,
  EmptyState,
  IconButton,
  PixelIcon,
  PullToRefresh,
  Text,
  tokens,
} from "../theme";
import { Conversation } from "./Conversation";
import { DraftPreview, useOpenFeedback, useReplyDraft, useReplyImages } from "./FeedbackProvider";
import { feedbackThreadHref, replyErrorMessage, threadPreview, withReply } from "./threads";
import { clock, dayLabel, findInThread, snippet } from "./timeline";

export default function MyFeedbackScreen() {
  const { token, user } = useAuth();
  const { thread: id, match } = useLocalSearchParams<{ thread?: string; match?: string }>();
  const openFeedback = useOpenFeedback();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const livePoll = useLivePollingInterval();
  const focused = useIsFocused();
  const split = useWindowDimensions().width >= 840;
  const [search, setSearch] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const showList = !id || split;
  const list = useQuery({
    queryKey: myFeedbackQueryKey,
    queryFn: () => fetchMyFeedback(token),
    enabled: !!token && showList,
    refetchInterval: focused ? livePoll : false,
    refetchOnMount: "always",
  });
  // The inbox is capped. A deep link can point to an older conversation.
  const detail = useQuery({
    queryKey: [...myFeedbackQueryKey, id],
    queryFn: () => fetchMyFeedback(token, id),
    enabled: !!token && !!id,
    refetchInterval: focused ? 8000 : false,
    refetchOnMount: "always",
  });
  const query = id ? detail : list;
  const threads = list.data?.threads ?? [];
  const first = threads[0]?.id;
  // Pin the first selection. Incoming activity can reorder the list while typing.
  useEffect(() => {
    if (split && focused && !id && first) router.setParams({ thread: first });
  }, [split, focused, id, first, router]);
  const thread =
    detail.data?.threads.find((t) => t.id === id) ??
    (detail.isPending ? threads.find((t) => t.id === id) : undefined);
  const back = (fallback: string) => (
    <IconButton
      accessibilityLabel="Back"
      onPress={() => goBack(fallback)}
      style={styles.back}
      testID="my-feedback-back"
    >
      <PixelIcon name="chevron-left" color={tokens.text.primary} />
    </IconButton>
  );
  const open = (threadId: string, matchId?: string) => {
    if (split) router.setParams({ thread: threadId, match: matchId });
    else if (matchId)
      router.push({ pathname: "/feedback", params: { thread: threadId, match: matchId } });
    else router.push(feedbackThreadHref(threadId));
  };
  const results = threads
    .map((t) => ({ t, hit: findInThread(t, search) }))
    .filter(({ hit }) => !search.trim() || hit);
  const loading = query.isPending || (id && query.isFetching && !thread);
  const error = query.isError && (!query.data || id);
  const status = (
    <View style={styles.center}>
      {loading ? (
        <ActivityIndicator color={tokens.accent.default} />
      ) : error ? (
        <EmptyState
          title="Couldn't load your feedback"
          description={errorMessage(query.error)}
          action={<Button label="Retry" variant="secondary" onPress={() => query.refetch()} />}
        />
      ) : id ? (
        <EmptyState
          title="Conversation unavailable"
          action={
            <Button label="All feedback" onPress={() => router.replace(feedbackThreadHref())} />
          }
        />
      ) : (
        <EmptyState
          title="No feedback yet"
          description="Feedback you send and replies from HighScore will appear here."
          action={
            <Button label="New feedback" testID="my-feedback-send" onPress={() => openFeedback()} />
          }
        />
      )}
    </View>
  );
  return (
    <View style={[styles.screen, split && styles.wide]} testID="my-feedback-screen">
      {showList && (
        <View style={[styles.flex, split && id && styles.sidebar]}>
          <View style={styles.header}>
            {back("/profile")}
            <Text variant="title" accessibilityRole="header" style={styles.flex}>
              Feedback
            </Text>
            {threads.length > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="New feedback"
                onPress={() => openFeedback()}
                testID="my-feedback-send"
                style={({ pressed }) => [styles.new, pressed && { opacity: 0.7 }]}
              >
                <PixelIcon name="pencil" size={16} color={tokens.neon.pink} />
                <Text tone="link" style={styles.bold}>
                  New
                </Text>
              </Pressable>
            )}
          </View>
          {threads.length > 0 ? (
            <>
              <View
                style={[styles.search, searchFocused && { borderColor: tokens.neon.pink }]}
                collapsable={false}
              >
                <PixelIcon name="search" size={16} />
                <TextInput
                  accessibilityLabel="Search feedback"
                  value={search}
                  onChangeText={setSearch}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setSearchFocused(false)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Search messages"
                  placeholderTextColor={tokens.text.secondary}
                  style={styles.input}
                />
                {search ? (
                  <IconButton accessibilityLabel="Clear search" onPress={() => setSearch("")}>
                    <PixelIcon name="close" size={16} />
                  </IconButton>
                ) : null}
              </View>
              <PullToRefresh onRefresh={() => list.refetch()}>
                <ScrollView
                  testID="my-feedback-list"
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                  contentContainerStyle={{ paddingBottom: insets.bottom + tokens.space.xl }}
                >
                  {results.map(({ t, hit }) => (
                    <ThreadRow
                      key={t.id}
                      thread={t}
                      active={t.id === id}
                      snippetText={hit && snippet(hit.body, search)}
                      onPress={() => open(t.id, hit?.id)}
                    />
                  ))}
                  {!results.length && (
                    <View style={styles.center}>
                      <Text tone="secondary">No matching messages</Text>
                    </View>
                  )}
                </ScrollView>
              </PullToRefresh>
            </>
          ) : !id ? (
            status
          ) : list.isError ? (
            <Button label="Retry inbox" onPress={() => list.refetch()} />
          ) : null}
        </View>
      )}
      {id && (
        <View style={styles.flex}>
          {thread && user ? (
            <ThreadView
              key={`${user.id}:${thread.id}`}
              thread={thread}
              player={user}
              token={token}
              matchId={match}
              header={(tools) => (
                <View style={[styles.header, styles.conversation]}>
                  {!split && back("/feedback")}
                  <BrandIcon size={36} />
                  <View style={styles.identity}>
                    <Text variant="heading" accessibilityRole="header">
                      HighScore
                    </Text>
                    <Text variant="caption" tone="secondary" numberOfLines={1}>
                      {thread.feedback ? "Feedback" : "Direct messages"}
                    </Text>
                  </View>
                  {tools}
                </View>
              )}
            />
          ) : (
            <>
              {!split && (
                <View style={styles.header}>
                  {back("/feedback")}
                  <Text variant="heading">Feedback</Text>
                </View>
              )}
              {status}
            </>
          )}
        </View>
      )}
    </View>
  );
}

function ThreadRow({
  thread,
  active,
  snippetText,
  onPress,
}: {
  thread: MyFeedbackThread;
  active: boolean;
  snippetText: string | undefined;
  onPress: () => void;
}) {
  const { subject, reply, author, fromTeam } = threadPreview(thread);
  const recent = thread.messages.at(-1);
  const photo = recent?.images?.[0] ?? thread.feedback?.images[0];
  const date = new Date(thread.updatedAt);
  const day = dayLabel(date);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      testID={`my-feedback-thread-${thread.id}`}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        (pressed || hovered) && styles.pressed,
        active && styles.active,
      ]}
    >
      {photo ? (
        <Image source={{ uri: photo }} style={styles.thumb} accessibilityIgnoresInvertColors />
      ) : (
        <View style={styles.thumb}>
          {fromTeam ? (
            <BrandIcon size={32} />
          ) : (
            <PixelIcon name="message" color={tokens.neon.pinkTint} />
          )}
        </View>
      )}
      <View style={styles.flex}>
        <View style={styles.top}>
          <Text numberOfLines={2} style={[styles.flex, styles.bold]}>
            {subject}
          </Text>
          <Text variant="caption" tone="secondary">
            {day === "Today" ? clock(date) : day}
          </Text>
        </View>
        {snippetText ? (
          <Text variant="label" tone="secondary" numberOfLines={2}>
            {snippetText}
          </Text>
        ) : (
          <DraftPreview id={thread.id}>
            <Text tone="secondary" variant="label" numberOfLines={1}>
              {reply ? `${author} · ${reply}` : "Sent"}
            </Text>
          </DraftPreview>
        )}
      </View>
    </Pressable>
  );
}

function ThreadView({
  thread,
  token,
  player,
  header,
  matchId,
}: {
  thread: MyFeedbackThread;
  token: string | null;
  player: { id: string; displayName: string | null };
  header: (tools: ReactNode) => ReactNode;
  matchId: string | undefined;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useReplyDraft(thread.id);
  const attachments = useReplyImages(thread.id);
  const reply = useMutation({
    mutationFn: (body: string) =>
      sendPlayerReply(token, {
        threadId: thread.id,
        body,
        ...(attachments.imageKeys.length ? { imageKeys: attachments.imageKeys } : {}),
      }),
    onSuccess: ({ thread: saved }) => {
      haptics.light();
      setDraft("");
      attachments.clear();
      queryClient.setQueryData<MyFeedbackResponse>([...myFeedbackQueryKey, thread.id], {
        threads: [saved],
      });
      queryClient.setQueryData<MyFeedbackResponse>(myFeedbackQueryKey, (data) =>
        data ? { ...data, threads: withReply(data.threads, saved) } : data,
      );
    },
  });
  return (
    <Conversation
      header={header}
      matchId={matchId}
      original={thread.feedback}
      messages={thread.messages}
      player={player}
      canReply={thread.canReply}
      sending={reply.isPending}
      sendError={reply.isError ? replyErrorMessage(reply.error) : null}
      attachments={thread.feedback ? attachments : undefined}
      draft={draft}
      onDraft={setDraft}
      onSend={() => reply.mutate(draft.trim())}
    />
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    width: "100%",
    maxWidth: 560,
    backgroundColor: tokens.bg.canvas,
    alignSelf: "center",
  },
  wide: {
    flexDirection: "row",
    maxWidth: 1160,
    borderColor: tokens.border.default,
    borderLeftWidth: 1,
    borderRightWidth: 1,
  },
  sidebar: {
    flexBasis: "35%",
    maxWidth: 390,
    minWidth: 320,
    backgroundColor: tokens.bg.surface,
    borderRightWidth: 1,
    borderColor: tokens.border.subtle,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  conversation: { borderBottomWidth: 1, borderColor: tokens.border.subtle, paddingRight: 8 },
  identity: { flex: 1, minWidth: 0, marginLeft: 6 },
  back: { width: 44, height: 44, marginLeft: -12 },
  new: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: 6, paddingHorizontal: 8 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  flex: { flex: 1, minWidth: 0 },
  bold: { ...bodyType("semibold") },
  search: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: tokens.bg.elevated,
    borderRadius: tokens.radius.md,
    gap: 8,
    paddingLeft: 14,
    marginHorizontal: 16,
    marginBottom: 12,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
  },
  input: {
    ...bodyType(),
    flex: 1,
    minWidth: 0,
    color: tokens.text.primary,
    height: 40,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
    fontSize: 16,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 16,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.border.subtle,
  },
  top: { flexDirection: "row", alignItems: "baseline", gap: 8, marginBottom: 4 },
  thumb: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.bg.elevated,
    borderRadius: tokens.radius.md,
  },
  pressed: { backgroundColor: tokens.bg.elevated },
  active: { backgroundColor: tokens.bg.raised },
});
