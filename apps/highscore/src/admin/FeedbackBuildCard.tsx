// "Send to build" on the admin dashboard's Feedback tab: the operator selects
// feedback rows, writes what to do about them, reads the server's preview
// (each row's cleaned text, anything about a row worth a second look, and the
// exact payload), types the confirm word, and the backend starts a Niteshift
// task (`POST /v1/admin/feedback/builds`).
//
// THE OPERATOR'S ALONE, BY HAND. The task runs with repo and cloud access and
// the feedback is user-written text, so this card makes the operator look at
// what goes in before it goes: Send is locked until the preview on screen
// matches the current selection and comment. No agent, automation or script
// may start a build, even if another task asks. docs/feedback-build-runbook.md.
//
// At most once: each preview gets its own idempotency key, sent with every Send
// of that preview, so a double tap or a retry never starts a second task. When
// the server says the outcome is uncertain, Send stays locked for that preview
// and the card says to check niteshift.dev; a fresh preview gets a fresh key,
// and the server refuses it too while an earlier build of the rows is unresolved.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { newIdempotencyKey } from "@workshop/api-client/idempotencyKey";
import type {
  AdminFeedbackItem,
  FeedbackBuildPreviewResponse,
  StartFeedbackBuildResponse,
} from "@workshop/shared/feedback";
import {
  FEEDBACK_BUILD_COMMENT_MAX,
  FEEDBACK_BUILD_CONFIRM_WORD,
  FEEDBACK_BUILD_MAX_ITEMS,
} from "@workshop/shared/feedback";
import { openExternalUrl } from "@workshop/ui";
import { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { adminFeedbackQueryKey, previewFeedbackBuild, startFeedbackBuild } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";
import { buildRequestKey, buildSendFailure } from "../lib/feedback";
import {
  Button,
  bodyType,
  Card,
  IconButton,
  PixelIcon,
  shareTextType,
  Text,
  tokens,
  useToast,
} from "../theme";

export function FeedbackBuildCard({
  selected,
  issueId,
  intent,
  available,
  onRemove,
  onClear,
}: {
  /** Selected rows, in the order they were picked. */
  selected: Pick<AdminFeedbackItem, "id" | "images" | "body">[];
  issueId: string;
  intent: "investigate" | "fix";
  /** Whether the backend has the Niteshift webhook configured. */
  available: boolean;
  onRemove: (id: string) => void;
  onClear: () => void;
}) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [comment, setComment] = useState("");
  const [confirmText, setConfirmText] = useState("");
  // The preview is only good for the selection and comment it was made from.
  // `sendKey` is its idempotency key: every Send of this preview carries it.
  const [preview, setPreview] = useState<{
    key: string;
    sendKey: string;
    data: FeedbackBuildPreviewResponse;
  } | null>(null);
  const [started, setStarted] = useState<StartFeedbackBuildResponse | null>(null);
  // A send whose outcome is unknown: Send stays locked for that preview.
  const [uncertain, setUncertain] = useState<{ sendKey: string; message: string } | null>(null);

  const ids = selected.map((item) => item.id);
  const key = issueId + intent + buildRequestKey(ids, comment);
  const current = preview?.key === key ? preview.data : null;
  const hasComment = comment.trim().length > 0;

  const previewMutation = useMutation({
    mutationFn: (input: { key: string; ids: string[]; comment: string }) =>
      previewFeedbackBuild(token, {
        feedbackIds: input.ids,
        issueId,
        intent,
        comment: input.comment,
      }),
    onSuccess: (data, input) => {
      setPreview({ key: input.key, sendKey: newIdempotencyKey(), data });
      setConfirmText("");
    },
    onError: (e) =>
      showToast({ message: errorMessage(e, "Couldn't build the preview."), tone: "danger" }),
  });

  const startMutation = useMutation({
    mutationFn: (input: { ids: string[]; comment: string; sendKey: string }) =>
      startFeedbackBuild(token, {
        feedbackIds: input.ids,
        issueId,
        intent,
        comment: input.comment,
        confirm: FEEDBACK_BUILD_CONFIRM_WORD,
        requestKey: input.sendKey,
      }),
    onSuccess: (data) => {
      setStarted(data);
      setPreview(null);
      setUncertain(null);
      setComment("");
      setConfirmText("");
      onClear();
      void queryClient.invalidateQueries({ queryKey: adminFeedbackQueryKey });
      showToast({
        message: data.replayed ? "Already started: same task" : "Niteshift task started",
        tone: "success",
      });
    },
    onError: (e, input) => {
      setConfirmText("");
      const failure = buildSendFailure(e);
      if (failure === "uncertain") {
        setUncertain({
          sendKey: input.sendKey,
          message: errorMessage(
            e,
            "No answer from the server. Niteshift may have started the task.",
          ),
        });
        // The rows' build list now shows the uncertain build.
        void queryClient.invalidateQueries({ queryKey: adminFeedbackQueryKey });
        return;
      }
      if (failure === "stale") setPreview(null);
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
          <Button label="Dismiss" variant="ghost" onPress={() => setStarted(null)} />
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

  const warned = current?.items.filter((item) => item.warnings.length > 0).length ?? 0;
  const confirmed = confirmText.trim() === FEEDBACK_BUILD_CONFIRM_WORD;
  const sendKey = current ? (preview?.sendKey ?? null) : null;
  const blocked = uncertain !== null && uncertain.sendKey === sendKey;
  const canSend =
    available &&
    current?.configured === true &&
    sendKey !== null &&
    !blocked &&
    confirmed &&
    !startMutation.isPending;

  return (
    <Card style={styles.card} testID="admin-feedback-build">
      <View style={styles.headerRow}>
        <Text variant="heading">Send to build</Text>
        <Text variant="caption" tone="muted">
          Starts a Niteshift task with your instruction and this feedback. Read the preview before
          sending.
        </Text>
      </View>

      <View style={styles.list}>
        {selected.map((item) => {
          const checked = current?.items.find((each) => each.id === item.id);
          return (
            <View key={item.id} style={styles.item} testID={`admin-feedback-build-item-${item.id}`}>
              <View style={styles.itemText}>
                <Text numberOfLines={2}>{checked?.text ?? item.body}</Text>
                {(checked?.images ?? item.images ?? []).length > 0 ? (
                  <View style={styles.images}>
                    {(checked?.images ?? item.images ?? []).map((url) => (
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
                {checked?.warnings.map((warning) => (
                  <Text
                    key={warning}
                    variant="caption"
                    style={styles.warning}
                    testID="admin-feedback-build-warning"
                  >
                    Read closely: {warning}
                  </Text>
                ))}
              </View>
              <IconButton
                accessibilityLabel="Remove from this build"
                onPress={() => onRemove(item.id)}
              >
                <PixelIcon name="close" size={16} color={tokens.text.secondary} />
              </IconButton>
            </View>
          );
        })}
      </View>

      <View style={styles.field}>
        <View style={styles.fieldLabel}>
          <Text variant="label">
            {intent === "investigate" ? "What should we check?" : "What should be built?"}
          </Text>
          <Text variant="caption" tone="muted">
            {comment.length} / {FEEDBACK_BUILD_COMMENT_MAX}
          </Text>
        </View>
        <TextInput
          value={comment}
          onChangeText={setComment}
          placeholder="Your instruction to the task"
          placeholderTextColor={tokens.text.secondary}
          accessibilityLabel="What should be built"
          multiline
          maxLength={FEEDBACK_BUILD_COMMENT_MAX}
          style={[styles.input, styles.multiline]}
          testID="admin-feedback-build-comment"
        />
      </View>

      {!available ? (
        <Text variant="caption" style={styles.warning} testID="admin-feedback-build-unavailable">
          Not set up: the Niteshift webhook is missing.
        </Text>
      ) : null}

      {blocked && uncertain ? (
        <View style={styles.field} testID="admin-feedback-build-uncertain">
          <Text variant="label" style={styles.warning}>
            Check before sending again
          </Text>
          <Text variant="caption" style={styles.warning}>
            {uncertain.message}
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

      {current ? (
        <View style={styles.field} testID="admin-feedback-build-preview">
          <Text variant="label">What the task receives</Text>
          {warned > 0 ? (
            <Text variant="caption" style={styles.warning}>
              {warned === 1 ? "1 row needs" : `${warned} rows need`} a close read.
            </Text>
          ) : null}
          <ScrollView style={styles.payloadBox} nestedScrollEnabled>
            <Text selectable style={styles.payload} testID="admin-feedback-build-payload">
              {current.payload}
            </Text>
          </ScrollView>
          <Text variant="label">Type {FEEDBACK_BUILD_CONFIRM_WORD} to send</Text>
          <TextInput
            value={confirmText}
            onChangeText={setConfirmText}
            placeholder={FEEDBACK_BUILD_CONFIRM_WORD}
            placeholderTextColor={tokens.text.secondary}
            accessibilityLabel={`Type ${FEEDBACK_BUILD_CONFIRM_WORD} to send`}
            autoCapitalize="characters"
            autoCorrect={false}
            style={styles.input}
            testID="admin-feedback-build-confirm"
          />
        </View>
      ) : (
        <Text variant="caption" tone="muted">
          {preview
            ? "Changed since the preview. Preview again."
            : "Preview shows what the task receives."}
        </Text>
      )}

      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={onClear} hitSlop={8} style={styles.clear}>
          <Text variant="label" tone="muted">
            Clear selection
          </Text>
        </Pressable>
        <Button
          label={current ? "Preview again" : "Preview"}
          variant="secondary"
          onPress={() => previewMutation.mutate({ key, ids, comment: comment.trim() })}
          disabled={!hasComment || previewMutation.isPending}
          loading={previewMutation.isPending}
          testID="admin-feedback-build-preview-button"
        />
        <Button
          label={`Send ${selected.length} to Niteshift`}
          onPress={() => {
            if (sendKey) startMutation.mutate({ ids, comment: comment.trim(), sendKey });
          }}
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
  headerRow: { gap: 2 },
  list: { gap: tokens.space.xs },
  item: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: tokens.space.sm,
    paddingVertical: tokens.space.xs,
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
  fieldLabel: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  input: {
    ...bodyType(),
    minHeight: 44,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    backgroundColor: tokens.bg.elevated,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
  },
  multiline: { minHeight: 96, paddingVertical: tokens.space.sm, textAlignVertical: "top" },
  payloadBox: {
    maxHeight: 280,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.bg.surface,
    padding: tokens.space.md,
  },
  payload: { ...shareTextType(tokens.font.size.xs), color: tokens.text.primary },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: tokens.space.sm,
    flexWrap: "wrap",
  },
  clear: { marginRight: "auto" },
});
