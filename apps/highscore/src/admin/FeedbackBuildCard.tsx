// Only an operator may start a feedback task. See docs/feedback-build-runbook.md.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { newIdempotencyKey } from "@workshop/api-client/idempotencyKey";
import type {
  StartFeedbackBuildRequest,
  StartFeedbackBuildResponse,
} from "@workshop/shared/feedback";
import { FEEDBACK_BUILD_COMMENT_MAX, FEEDBACK_BUILD_MAX_ITEMS } from "@workshop/shared/feedback";
import type { TaskSelection } from "@workshop/shared/feedbackDesk";
import { openExternalUrl } from "@workshop/ui";
import { useRef, useState } from "react";
import { Image, Pressable, StyleSheet, TextInput, View } from "react-native";
import { adminFeedbackQueryKey, startFeedbackBuild } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";
import { buildRequestKey, buildSendFailure } from "../lib/feedback";
import { Button, bodyType, Card, IconButton, PixelIcon, Text, tokens, useToast } from "../theme";

export function FeedbackBuildCard({
  selected,
  intent,
  available,
  onRemove,
  onClear,
  onStarted,
}: {
  selected: TaskSelection["reports"];
  intent: "investigate" | "fix";
  /** Whether the backend has the Niteshift webhook configured. */
  available: boolean;
  onRemove: (id: string) => void;
  onClear: () => void;
  onStarted: () => void;
}) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [comment, setComment] = useState("");
  // Reuse the key on retry. A ref also guards taps before the pending render.
  const lastSend = useRef<{ key: string; requestKey: string } | null>(null);
  const sending = useRef(false);
  const [started, setStarted] = useState<StartFeedbackBuildResponse | null>(null);
  const [uncertain, setUncertain] = useState<string | null>(null);

  const startMutation = useMutation({
    mutationFn: (input: StartFeedbackBuildRequest) => startFeedbackBuild(token, input),
    onSuccess: (data) => {
      setStarted(data);
      onStarted();
      void queryClient.invalidateQueries({ queryKey: adminFeedbackQueryKey });
      showToast({
        message: data.replayed ? "Already started: same task" : "Niteshift task started",
        tone: "success",
      });
    },
    onError: (e) => {
      sending.current = false;
      const failure = buildSendFailure(e);
      if (failure === "uncertain") {
        setUncertain(
          errorMessage(e, "No answer from the server. Niteshift may have started the task."),
        );
        // The rows' build list now shows the uncertain build.
        void queryClient.invalidateQueries({ queryKey: adminFeedbackQueryKey });
        return;
      }
      if (failure === "stale") lastSend.current = null;
      showToast({ message: errorMessage(e, "Couldn't start the task."), tone: "danger" });
    },
  });

  if (selected.length === 0) {
    if (!started) return null;
    // An older backend sends only `taskUrl`.
    const taskUrls = started.taskUrls ?? (started.taskUrl ? [started.taskUrl] : []);
    return (
      <Card style={styles.card} testID="admin-feedback-build-started">
        <Text variant="label">
          {taskUrls.length > 1 ? `${taskUrls.length} tasks started` : "Task started"}
        </Text>
        <Text variant="caption" tone="muted">
          Check progress in Niteshift. Starting a task keeps player conversations open.
        </Text>
        <View style={styles.actions}>
          <Button label="Dismiss" variant="ghost" onPress={onClear} />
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

  const canSend = available && !uncertain && !startMutation.isPending;
  function send() {
    if (!canSend || sending.current) return;
    const feedbackIds = selected.map((item) => item.id);
    const instruction =
      comment.trim() ||
      (intent === "investigate"
        ? "Investigate the reported issue and summarize your findings."
        : "Verify the reported issue and open a PR with a focused fix if warranted.");
    const key = intent + buildRequestKey(feedbackIds, instruction);
    if (lastSend.current?.key !== key) lastSend.current = { key, requestKey: newIdempotencyKey() };
    sending.current = true;
    startMutation.mutate({
      feedbackIds,
      intent,
      comment: instruction,
      requestKey: lastSend.current.requestKey,
    });
  }

  return (
    <Card style={styles.card} testID="admin-feedback-build">
      <View style={styles.list}>
        {selected.map((item, index) => (
          <View
            key={item.id}
            style={[styles.item, index > 0 && styles.divider]}
            testID={`admin-feedback-build-item-${item.id}`}
          >
            <View style={styles.itemText}>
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
            <IconButton
              accessibilityLabel="Remove report"
              disabled={startMutation.isPending}
              onPress={() => onRemove(item.id)}
            >
              <PixelIcon name="close" size={16} color={tokens.text.secondary} />
            </IconButton>
          </View>
        ))}
      </View>

      <View style={styles.field}>
        <TextInput
          value={comment}
          onChangeText={setComment}
          placeholder="Additional instructions (optional)"
          editable={!startMutation.isPending}
          placeholderTextColor={tokens.text.secondary}
          accessibilityLabel="Additional instructions (optional)"
          multiline
          maxLength={FEEDBACK_BUILD_COMMENT_MAX}
          style={styles.input}
          testID="admin-feedback-build-comment"
        />
      </View>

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
            {uncertain}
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
      ) : null}

      <View style={styles.actions}>
        <Button
          label="Send to Niteshift"
          onPress={send}
          disabled={!canSend}
          loading={startMutation.isPending}
          testID="admin-feedback-build-send"
        />
      </View>
      {selected.length >= FEEDBACK_BUILD_MAX_ITEMS ? (
        <Text variant="caption" tone="muted">
          {FEEDBACK_BUILD_MAX_ITEMS} rows max per task.
        </Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: tokens.space.md },
  list: { gap: tokens.space.xs },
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
