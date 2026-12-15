// Only an operator may start a feedback task. See docs/feedback-build-runbook.md.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { newIdempotencyKey } from "@workshop/api-client/idempotencyKey";
import type {
  StartFeedbackBuildRequest,
  StartFeedbackBuildResponse,
} from "@workshop/shared/feedback";
import { FEEDBACK_BUILD_COMMENT_MAX } from "@workshop/shared/feedback";
import type { TaskSelection } from "@workshop/shared/feedbackDesk";
import { openExternalUrl } from "@workshop/ui";
import { useRef, useState } from "react";
import { Image, Pressable, StyleSheet, TextInput, View } from "react-native";
import { adminFeedbackQueryKey, startFeedbackBuild } from "../api/feedback";
import { ProfileName } from "../components/ProfileName";
import { useAuth } from "../hooks/useAuth";
import { buildRequestKey, buildSendFailure, feedbackBuildRequest } from "../lib/feedback";
import { Button, bodyType, Card, IconButton, PixelIcon, Text, tokens, useToast } from "../theme";
import { s, sender } from "./deskParts";

// Keep the send and its retry key alive when switching between paste and start.
export function useFeedbackBuild() {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [comment, setComment] = useState("");
  // Reuse the key on retry. A ref also guards taps before the pending render.
  const lastSend = useRef<{ key: string; requestKey: string } | null>(null);
  const sending = useRef(false);

  const startMutation = useMutation({
    mutationFn: (input: StartFeedbackBuildRequest) => startFeedbackBuild(token, input),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: adminFeedbackQueryKey });
      showToast({
        message: data.replayed ? "Already started: same task" : "Niteshift task started",
        tone: "success",
      });
    },
    onError: (e) => {
      const failure = buildSendFailure(e);
      if (failure === "uncertain") {
        // The rows' build list now shows the uncertain build.
        void queryClient.invalidateQueries({ queryKey: adminFeedbackQueryKey });
        return;
      }
      sending.current = false;
      if (failure === "stale") lastSend.current = null;
    },
  });

  const error = startMutation.error;
  const uncertain = error && buildSendFailure(error) === "uncertain";
  function send(ids: string[]) {
    if (uncertain || sending.current) return;
    const request = feedbackBuildRequest(ids, comment);
    const key = buildRequestKey(request.feedbackIds, request.comment);
    if (lastSend.current?.key !== key) lastSend.current = { key, requestKey: newIdempotencyKey() };
    sending.current = true;
    startMutation.mutate({ ...request, requestKey: lastSend.current.requestKey });
  }

  return {
    comment,
    setComment,
    send,
    uncertain,
    error,
    started: startMutation.data,
    sending: startMutation.isPending,
  };
}

export function BuildStarted({
  started,
  done,
}: {
  started: StartFeedbackBuildResponse;
  done: () => void;
}) {
  // An older backend sends only `taskUrl`.
  const taskUrls = started.taskUrls ?? (started.taskUrl ? [started.taskUrl] : []);
  return (
    <Card style={styles.card} testID="admin-feedback-build-started">
      <Text variant="heading">
        {taskUrls.length > 1 ? `${taskUrls.length} tasks started` : "Task started"}
      </Text>
      <Text variant="label" tone="secondary">
        If Niteshift opens a PR, review it and say “ship it” in the task to approve the merge.
      </Text>
      <View style={styles.actions}>
        <Button label="Done" variant="ghost" onPress={done} />
        {taskUrls.map((url, i) => (
          <Button
            key={url}
            label={taskUrls.length > 1 ? `Open task ${i + 1}` : "Open the task"}
            onPress={() => openExternalUrl(url)}
            testID="admin-feedback-build-open-task"
          />
        ))}
      </View>
    </Card>
  );
}

export function FeedbackBuildCard({
  selected,
  build,
  available,
  disabled,
  onRemove,
}: {
  selected: TaskSelection["reports"];
  build: ReturnType<typeof useFeedbackBuild>;
  available: boolean;
  disabled: boolean;
  onRemove: (id: string) => void;
}) {
  const { comment, setComment, uncertain, sending, send } = build;
  const canSend = available && !disabled && !uncertain && !sending && selected.length > 0;
  return (
    <View style={s.block} testID="admin-feedback-build">
      <View style={s.tight}>
        <Text variant="heading">New task</Text>
        <Text variant="label" tone="secondary">
          Only original reports and attachments go to Niteshift. Replies and private notes stay
          here.
        </Text>
      </View>
      <View style={s.inset}>
        {selected.map((item, index) => (
          <View
            key={item.id}
            style={[styles.item, index > 0 && styles.divider]}
            testID={`admin-feedback-build-item-${item.id}`}
          >
            <View style={styles.itemText}>
              {selected.length > 1 && (
                <ProfileName userId={item.user.id} variant="label" tone="secondary">
                  {sender(item)}
                </ProfileName>
              )}
              <Text>{item.body}</Text>
              {item.images.length > 0 ? (
                <View style={styles.images}>
                  {item.images.map((url) => (
                    <Pressable
                      key={url}
                      accessibilityRole="link"
                      accessibilityLabel="Open image"
                      onPress={() => openExternalUrl(url)}
                    >
                      <Image
                        source={{ uri: url }}
                        style={styles.image}
                        accessibilityIgnoresInvertColors
                      />
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {item.warnings?.map((warning) => (
                <Text
                  key={warning}
                  variant="caption"
                  style={styles.warning}
                  testID="admin-feedback-build-warning"
                >
                  {warning}
                </Text>
              ))}
            </View>
            {selected.length > 1 && (
              <IconButton
                accessibilityLabel="Remove report from new task"
                disabled={sending || !!uncertain}
                onPress={() => onRemove(item.id)}
              >
                <PixelIcon name="close" size={16} color={tokens.text.secondary} />
              </IconButton>
            )}
          </View>
        ))}
      </View>

      <TextInput
        value={comment}
        onChangeText={setComment}
        placeholder="Custom instructions (optional)"
        editable={!sending && !uncertain}
        placeholderTextColor={tokens.text.secondary}
        accessibilityLabel="Custom instructions (optional)"
        multiline
        maxLength={FEEDBACK_BUILD_COMMENT_MAX}
        style={styles.input}
        testID="admin-feedback-build-comment"
      />

      {!available ? (
        <Text variant="caption" style={styles.warning} testID="admin-feedback-build-unavailable">
          Not set up: the Niteshift webhook is missing.
        </Text>
      ) : null}

      {uncertain ? (
        <View style={styles.field} testID="admin-feedback-build-uncertain">
          <Text variant="label" style={styles.warning}>
            Check before sending again
          </Text>
          <Text variant="caption" style={styles.warning}>
            {errorMessage(
              build.error,
              "No answer from the server. Niteshift may have started the task.",
            )}
          </Text>
          <Text variant="caption" tone="muted">
            Find the task on niteshift.dev. Sending again is locked so a second task can't start.
          </Text>
          <View style={styles.actions}>
            <Button
              label="Open niteshift.dev"
              variant="secondary"
              onPress={() => openExternalUrl("https://niteshift.dev")}
              testID="admin-feedback-build-check"
            />
          </View>
        </View>
      ) : build.error ? (
        <Text tone="danger" accessibilityRole="alert">
          {errorMessage(build.error, "Couldn't start the task.")}
        </Text>
      ) : null}

      <Text variant="label" tone="secondary">
        {!comment.trim() && "Niteshift investigates and opens a PR if a fix is needed. "}
        Merging requires your approval in the task.
      </Text>
      <Button
        label="Start new task"
        onPress={() => canSend && send(selected.map((item) => item.id))}
        disabled={!canSend}
        loading={sending}
        testID="admin-feedback-build-send"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: tokens.space.md },
  item: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: tokens.space.sm,
    paddingVertical: tokens.space.xs,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: tokens.border.subtle,
  },
  itemText: { flex: 1, minWidth: 0, gap: 2 },
  images: { flexDirection: "row", gap: tokens.space.sm, paddingVertical: tokens.space.xs },
  image: {
    width: 64,
    height: 64,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  warning: { color: tokens.status.warning },
  field: { gap: tokens.space.sm },
  input: {
    ...bodyType(),
    minHeight: 68,
    paddingVertical: tokens.space.sm,
    textAlignVertical: "top",
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    backgroundColor: tokens.bg.elevated,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: tokens.space.sm,
    flexWrap: "wrap",
  },
});
