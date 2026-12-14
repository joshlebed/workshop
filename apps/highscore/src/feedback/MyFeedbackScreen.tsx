// /feedback lists the player's conversations. A list tap, push or inbox link
// opens /feedback?thread=<id> with just that conversation, including "direct".
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type { MyFeedbackResponse, MyFeedbackThread } from "@workshop/shared/feedback";
import { formatRelative, haptics } from "@workshop/ui";
import { goBack } from "@workshop/ui/navigation";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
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
  Screen,
  Text,
  tokens,
} from "../theme";
import { Conversation } from "./Conversation";
import { useOpenFeedback, useReplyDraft, useReplyImages } from "./FeedbackProvider";
import { feedbackThreadHref, replyErrorMessage, threadPreview, withReply } from "./threads";

export default function MyFeedbackScreen() {
  const { token, user } = useAuth();
  const { thread: id } = useLocalSearchParams<{ thread?: string }>();
  const openFeedback = useOpenFeedback();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const livePoll = useLivePollingInterval();
  const query = useQuery({
    queryKey: id ? [...myFeedbackQueryKey, id] : myFeedbackQueryKey,
    queryFn: () => fetchMyFeedback(token, id),
    enabled: !!token,
    refetchInterval: livePoll,
    // An inbox link can arrive before the cached list includes the new reply.
    refetchOnMount: "always",
  });
  const threads = query.data?.threads ?? [];
  const thread = threads.find((t) => t.id === id);
  const header = (
    <View style={styles.header}>
      <IconButton
        accessibilityLabel="Back"
        onPress={() => goBack(id ? "/feedback" : "/profile")}
        style={styles.back}
        testID="my-feedback-back"
      >
        <PixelIcon name="chevron-left" color={tokens.text.primary} />
      </IconButton>
      <Text variant="title" accessibilityRole="header" style={styles.flex}>
        {thread ? (thread.feedback ? "Your feedback" : "HighScore") : "Feedback"}
      </Text>
      {!id && threads.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New feedback"
          onPress={() => openFeedback()}
          testID="my-feedback-send"
          style={({ pressed }) => [styles.new, pressed && styles.pressed]}
        >
          <PixelIcon name="plus" size={16} color={tokens.neon.pink} />
          <Text tone="link" style={styles.bold}>
            New
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  return (
    <Screen testID="my-feedback-screen">
      {thread && user ? (
        <ThreadView
          key={`${user.id}:${thread.id}`}
          thread={thread}
          player={user}
          token={token}
          header={header}
        />
      ) : (
        <>
          {header}
          {query.isPending || (id && query.isFetching) ? (
            <View style={styles.center}>
              <ActivityIndicator color={tokens.accent.default} />
            </View>
          ) : query.isError && (!query.data || id) ? (
            <View style={styles.center}>
              <EmptyState
                title="Couldn't load your feedback"
                description={errorMessage(query.error)}
                action={
                  <Button label="Retry" variant="secondary" onPress={() => query.refetch()} />
                }
              />
            </View>
          ) : id ? (
            <View style={styles.center}>
              <EmptyState
                title="Conversation unavailable"
                action={
                  <Button
                    label="All feedback"
                    onPress={() => router.replace(feedbackThreadHref())}
                  />
                }
              />
            </View>
          ) : threads.length === 0 ? (
            <View style={styles.center} testID="my-feedback-empty">
              <EmptyState
                title="No feedback yet"
                description="Feedback you send and replies from HighScore will appear here."
                action={
                  <Button
                    label="New feedback"
                    onPress={() => openFeedback()}
                    testID="my-feedback-send"
                  />
                }
              />
            </View>
          ) : (
            <PullToRefresh onRefresh={() => query.refetch()}>
              <ScrollView
                testID="my-feedback-list"
                contentContainerStyle={{ paddingBottom: insets.bottom + tokens.space.xl }}
              >
                {threads.map((t) => (
                  <ThreadRow
                    key={t.id}
                    thread={t}
                    onPress={() => router.push(feedbackThreadHref(t.id))}
                  />
                ))}
              </ScrollView>
            </PullToRefresh>
          )}
        </>
      )}
    </Screen>
  );
}

function ThreadRow({ thread, onPress }: { thread: MyFeedbackThread; onPress: () => void }) {
  const { subject, reply, author, fromTeam } = threadPreview(thread);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={`my-feedback-thread-${thread.id}`}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        (pressed || hovered) && styles.pressed,
      ]}
    >
      <View style={styles.flex}>
        <Text numberOfLines={2} style={styles.bold}>
          {subject}
        </Text>
        <View style={styles.meta}>
          {fromTeam ? <BrandIcon size={20} /> : null}
          <Text variant="label" tone={fromTeam ? "primary" : "secondary"}>
            {author}
          </Text>
          <Text variant="label" tone="secondary">
            ·
          </Text>
          <Text variant="label" tone="secondary">
            {formatRelative(thread.updatedAt)}
          </Text>
          {thread.feedback?.images.length || thread.messages.some((m) => m.images?.length) ? (
            <PixelIcon name="image" size={16} />
          ) : null}
        </View>
        {reply && (
          <Text tone="secondary" style={styles.preview} numberOfLines={2}>
            {reply}
          </Text>
        )}
      </View>
      <PixelIcon name="chevron-right" size={24} />
    </Pressable>
  );
}

function ThreadView({
  thread,
  token,
  player,
  header,
}: {
  thread: MyFeedbackThread;
  token: string | null;
  player: { id: string; displayName: string | null };
  header: React.ReactNode;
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
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.lg,
    paddingTop: tokens.space.lg,
    paddingBottom: tokens.space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.border.subtle,
  },
  back: { width: 44, height: 44, marginLeft: -tokens.space.md },
  new: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    gap: tokens.space.xs,
    paddingHorizontal: tokens.space.sm,
  },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  flex: { flex: 1, minWidth: 0 },
  bold: { ...bodyType("semibold") },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingVertical: tokens.space.lg,
    marginHorizontal: tokens.space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.border.subtle,
  },
  pressed: { backgroundColor: tokens.bg.surface },
  meta: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: tokens.space.sm },
  preview: { fontSize: 15, lineHeight: 21, marginTop: tokens.space.xs },
});
