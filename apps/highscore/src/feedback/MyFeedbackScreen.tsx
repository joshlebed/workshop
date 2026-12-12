// The player's threads with the HighScore team (`/feedback`, from You →
// Help → Feedback once there is a thread, team rows in the inbox and their
// pushes). "Send new feedback" opens the Feedback sheet: a new thread. Every
// feedback they sent, newest activity first, with what HighScore wrote back
// and their own answers; and, once the team has written to them directly,
// "Messages from HighScore". `?thread=<id>` puts one thread first.
//
// A player answers in a thread only after the team has written there
// (`canReply`, decided by the server). Only the admin writes as the team.
// The text is everyone's own words, rendered only as text. Rules and copy:
// `threads.ts`.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { useLivePollingInterval } from "@workshop/api-client/useLivePollingInterval";
import type {
  MyFeedbackResponse,
  MyFeedbackThread,
  PlayerMessage,
} from "@workshop/shared/feedback";
import { PLAYER_MESSAGE_MAX_LENGTH } from "@workshop/shared/feedback";
import { formatRelative, haptics } from "@workshop/ui";
import { goBack } from "@workshop/ui/navigation";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  StyleSheet,
  TextInput,
  type TextStyle,
  View,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { fetchMyFeedback, myFeedbackQueryKey, sendPlayerReply } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";
import {
  Button,
  bodyType,
  EmptyState,
  glow,
  IconButton,
  PixelIcon,
  Screen,
  Text,
  tokens,
  useToast,
} from "../theme";
import { useOpenFeedback } from "./FeedbackProvider";
import { canSendReply, orderThreads, threadTitle } from "./threads";

export default function MyFeedbackScreen() {
  const { token } = useAuth();
  const params = useLocalSearchParams<{ thread?: string }>();
  const openFeedback = useOpenFeedback();
  const livePoll = useLivePollingInterval();
  const query = useQuery({
    queryKey: myFeedbackQueryKey,
    queryFn: () => fetchMyFeedback(token),
    enabled: !!token,
    refetchInterval: livePoll,
  });
  const threads = orderThreads(query.data?.threads ?? [], params.thread);

  return (
    <Screen style={styles.root} testID="my-feedback-screen">
      <View style={styles.headerNav}>
        <IconButton
          accessibilityLabel="Back"
          onPress={() => goBack("/profile")}
          testID="my-feedback-back"
        >
          <PixelIcon name="chevron-left" size={24} color={tokens.text.primary} />
        </IconButton>
        <Text variant="title">Feedback</Text>
        <View style={styles.navSpacer} />
      </View>

      {query.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={tokens.accent.default} />
        </View>
      ) : query.isError && !query.data ? (
        <View style={styles.center}>
          <EmptyState
            title="Couldn't load your feedback"
            description={errorMessage(query.error)}
            action={<Button label="Retry" variant="secondary" onPress={() => query.refetch()} />}
          />
        </View>
      ) : (
        <KeyboardAwareScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          bottomOffset={tokens.space.lg}
          testID="my-feedback-list"
        >
          <View style={styles.intro}>
            <Text tone="secondary" style={styles.flex}>
              HighScore reads everything you send. Replies show up here and in your inbox.
            </Text>
            <Button
              label="Send new feedback"
              onPress={() => openFeedback()}
              testID="my-feedback-send"
            />
          </View>
          {threads.length === 0 ? (
            <Text tone="secondary" testID="my-feedback-empty">
              Nothing yet. Feedback you send shows up here.
            </Text>
          ) : (
            threads.map((thread) => (
              <ThreadView
                key={thread.id}
                thread={thread}
                token={token}
                focused={thread.id === params.thread}
              />
            ))
          )}
        </KeyboardAwareScrollView>
      )}
    </Screen>
  );
}

function ThreadView({
  thread,
  token,
  focused,
}: {
  thread: MyFeedbackThread;
  token: string | null;
  focused: boolean;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [draft, setDraft] = useState("");
  const [inputFocused, setInputFocused] = useState(false);

  const reply = useMutation({
    mutationFn: (body: string) => sendPlayerReply(token, thread.id, body),
    onSuccess: ({ thread: saved }) => {
      haptics.light();
      setDraft("");
      queryClient.setQueryData<MyFeedbackResponse>(myFeedbackQueryKey, (data) =>
        data
          ? { ...data, threads: data.threads.map((t) => (t.id === saved.id ? saved : t)) }
          : data,
      );
    },
    onError: (e) =>
      showToast({ message: errorMessage(e, "Couldn't send your reply."), tone: "danger" }),
  });
  const canSend = canSendReply(draft) && !reply.isPending;

  return (
    <View
      style={[styles.thread, focused && styles.threadFocused]}
      testID={`my-feedback-thread-${thread.id}`}
    >
      <Text style={styles.threadTitle}>{threadTitle(thread)}</Text>

      {thread.feedback ? (
        <View style={[styles.bubble, styles.mine]} testID="my-feedback-original">
          <Text variant="caption" tone="muted">
            You · {formatRelative(thread.feedback.createdAt)}
          </Text>
          <Text selectable>{thread.feedback.body}</Text>
          {thread.feedback.images.length > 0 ? (
            <View style={styles.images}>
              {thread.feedback.images.map((url) => (
                <Image
                  key={url}
                  source={{ uri: url }}
                  style={styles.image}
                  accessibilityIgnoresInvertColors
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {thread.messages.map((message) => (
        <MessageBubble key={message.id} message={message} />
      ))}

      {thread.canReply ? (
        <View style={styles.reply}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            onFocus={() => setInputFocused(true)}
            onBlur={() => setInputFocused(false)}
            placeholder="Reply to HighScore"
            placeholderTextColor={tokens.text.muted}
            accessibilityLabel="Reply to HighScore"
            multiline
            maxLength={PLAYER_MESSAGE_MAX_LENGTH}
            editable={!reply.isPending}
            style={[styles.input, inputFocused && styles.inputFocused]}
            testID="my-feedback-reply-input"
          />
          <Button
            label="Send"
            onPress={() => reply.mutate(draft.trim())}
            disabled={!canSend}
            loading={reply.isPending}
            testID="my-feedback-reply-send"
          />
        </View>
      ) : thread.feedback ? (
        <Text variant="caption" tone="muted">
          No reply yet. When HighScore answers, you can reply here.
        </Text>
      ) : null}
    </View>
  );
}

function MessageBubble({ message }: { message: PlayerMessage }) {
  return (
    <View
      style={[styles.bubble, message.fromAdmin ? styles.team : styles.mine]}
      testID={message.fromAdmin ? "my-feedback-team-message" : "my-feedback-my-message"}
    >
      <Text variant="caption" tone={message.fromAdmin ? "spotlight" : "muted"}>
        {message.fromAdmin ? "HighScore" : "You"} · {formatRelative(message.createdAt)}
      </Text>
      <Text selectable>{message.body}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  headerNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: tokens.space.sm,
    paddingTop: tokens.space.xl,
    paddingBottom: tokens.space.sm,
  },
  navSpacer: { width: 40, height: 40 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: tokens.space.lg,
  },
  body: {
    paddingHorizontal: tokens.space.xl,
    paddingTop: tokens.space.lg,
    paddingBottom: tokens.space.xxl * 2,
    gap: tokens.space.xl,
  },
  intro: { gap: tokens.space.md, alignItems: "flex-start" },
  flex: { flexShrink: 1 },
  // Ruled, not boxed, like the You page.
  thread: {
    gap: tokens.space.sm,
    paddingTop: tokens.space.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: tokens.border.default,
  },
  threadFocused: { borderTopColor: tokens.neon.pink },
  threadTitle: { ...bodyType("semibold"), color: tokens.text.primary },
  bubble: {
    gap: tokens.space.xs,
    maxWidth: "88%",
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.sm,
    borderRadius: tokens.radius.md,
    borderWidth: tokens.bezel,
  },
  // The player's words on the right, the team's on the left.
  mine: {
    alignSelf: "flex-end",
    backgroundColor: tokens.bg.elevated,
    borderColor: tokens.border.default,
  },
  team: {
    alignSelf: "flex-start",
    backgroundColor: tokens.bg.surface,
    borderColor: tokens.neon.yellow,
  },
  images: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm },
  image: {
    width: 72,
    height: 72,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.bg.surface,
  },
  reply: { gap: tokens.space.sm, alignItems: "flex-end" },
  input: {
    ...bodyType(),
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
    alignSelf: "stretch",
    minHeight: 48,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.sm,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    backgroundColor: tokens.bg.elevated,
    textAlignVertical: "top",
  },
  inputFocused: {
    borderColor: tokens.neon.pink,
    ...(glow(tokens.neon.pinkGlow, 8) as TextStyle),
  },
});
