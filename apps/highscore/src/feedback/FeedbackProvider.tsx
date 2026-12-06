// The in-app Feedback sheet, mounted once at the root. Any screen opens it
// with `useOpenFeedback()`; the floating `FeedbackButton` and the You page's
// "Send feedback" row are the two entry points. One text box, keyboard up on
// open, Send. The words go to `POST /v1/feedback` with where the person was
// (rules and copy: `src/lib/feedback.ts`).
//
// The draft lives here, not in the sheet, so a stray backdrop tap or Cancel
// never loses what someone typed: reopening shows it again. It is cleared on
// a successful send and when the signed-in account changes.

import { useMutation } from "@tanstack/react-query";
import { FEEDBACK_MAX_LENGTH } from "@workshop/shared/feedback";
import Constants from "expo-constants";
import { useSegments } from "expo-router";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { Platform, StyleSheet, TextInput, type TextInputKeyPressEvent, View } from "react-native";
import { sendFeedback } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";
import {
  canSendFeedback,
  FEEDBACK_PLACEHOLDER,
  FEEDBACK_SENT_MESSAGE,
  type FeedbackContext,
  type FeedbackScreenContext,
  feedbackContextLine,
  feedbackCounter,
  feedbackScreen,
  feedbackSendErrorMessage,
} from "../lib/feedback";
import { Button, bodyType, Sheet, Text, tokens, useToast } from "../theme";

const OpenFeedbackContext = createContext<((context: FeedbackContext) => void) | null>(null);

/** The same version the request's `X-Workshop-App-Version` header carries, so the line shows what is stored. */
const APP_VERSION = Constants.expoConfig?.version ?? null;

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const { showToast } = useToast();
  // Non-null while the sheet is open; `snapshot` keeps the content rendered
  // through the exit animation.
  const [open, setOpen] = useState<FeedbackContext | null>(null);
  const [snapshot, setSnapshot] = useState<FeedbackContext | null>(null);
  const [draft, setDraft] = useState("");

  const userId = user?.id ?? null;
  // A draft belongs to the account that typed it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on account change only
  useEffect(() => {
    setDraft("");
    setOpen(null);
  }, [userId]);

  const openFeedback = useCallback((context: FeedbackContext) => {
    setSnapshot(context);
    setOpen(context);
  }, []);
  const close = useCallback(() => setOpen(null), []);

  const mutation = useMutation({
    mutationFn: (input: { body: string; context: FeedbackContext }) =>
      sendFeedback(
        {
          body: input.body,
          screen: input.context.screen,
          ...(input.context.gameId ? { gameId: input.context.gameId } : {}),
          ...(input.context.periodKey ? { periodKey: input.context.periodKey } : {}),
        },
        token,
      ),
    onSuccess: (_data, input) => {
      // Keep anything typed after Send was pressed (the sheet may have been
      // dismissed and reopened while the request was out).
      setDraft((current) => (current.trim() === input.body ? "" : current));
      showToast({ message: FEEDBACK_SENT_MESSAGE, tone: "success" });
      setOpen(null);
    },
    onError: (error) => {
      showToast({ message: feedbackSendErrorMessage(error), tone: "danger" });
    },
  });

  const pending = mutation.isPending;
  const canSend = canSendFeedback(draft, pending) && Boolean(token);
  const submit = () => {
    if (!snapshot || !canSend) return;
    mutation.mutate({ body: draft.trim(), context: snapshot });
  };

  // Web: Ctrl/⌘+Enter sends; a bare Enter stays a new line.
  const onKeyPress = (event: TextInputKeyPressEvent) => {
    if (Platform.OS !== "web" || event.nativeEvent.key !== "Enter") return;
    const keys = event.nativeEvent as unknown as { metaKey?: boolean; ctrlKey?: boolean };
    if (keys.metaKey || keys.ctrlKey) {
      event.preventDefault();
      submit();
    }
  };

  const counter = feedbackCounter(draft);

  return (
    <OpenFeedbackContext.Provider value={openFeedback}>
      {children}
      <Sheet
        visible={open !== null && Boolean(token)}
        onRequestClose={close}
        onClosed={() => setSnapshot(null)}
        testID="feedback-sheet"
      >
        {snapshot ? (
          <View style={styles.content}>
            <Text variant="heading" numberOfLines={1}>
              Feedback
            </Text>
            <TextInput
              // Uncontrolled on purpose: the platform owns the text and this
              // only listens. With `value`, a busy JS thread (a cold launch)
              // wrote stale text back over newer keystrokes on iOS and typed
              // characters vanished. The box mounts with each open, so
              // `defaultValue` is what restores a kept draft.
              defaultValue={draft}
              onChangeText={setDraft}
              onKeyPress={onKeyPress}
              placeholder={FEEDBACK_PLACEHOLDER}
              placeholderTextColor={tokens.text.secondary}
              accessibilityLabel="Your feedback"
              multiline
              autoFocus
              maxLength={FEEDBACK_MAX_LENGTH}
              style={styles.input}
              testID="feedback-input"
            />
            <View style={styles.meta}>
              <Text
                variant="caption"
                tone="muted"
                style={styles.metaText}
                testID="feedback-context"
              >
                {feedbackContextLine({ context: snapshot, version: APP_VERSION, os: Platform.OS })}
              </Text>
              {counter ? (
                <Text variant="caption" tone="muted" testID="feedback-counter">
                  {counter}
                </Text>
              ) : null}
            </View>
            <View style={styles.actions}>
              <Button
                label="Cancel"
                variant="ghost"
                onPress={close}
                disabled={pending}
                testID="feedback-cancel"
              />
              <Button
                label="Send"
                onPress={submit}
                disabled={!canSend}
                loading={pending}
                testID="feedback-send"
              />
            </View>
          </View>
        ) : null}
      </Sheet>
    </OpenFeedbackContext.Provider>
  );
}

/**
 * Open the Feedback sheet from the current screen. The route is read here;
 * pass what only the screen knows (the game and day on a board).
 */
export function useOpenFeedback(): (context?: FeedbackScreenContext) => void {
  const open = useContext(OpenFeedbackContext);
  if (!open) throw new Error("useOpenFeedback must be used within FeedbackProvider");
  const segments = useSegments();
  const screen = feedbackScreen(segments);
  return useCallback(
    (context: FeedbackScreenContext = {}) => open({ ...context, screen }),
    [open, screen],
  );
}

const styles = StyleSheet.create({
  content: { gap: tokens.space.md },
  input: {
    ...bodyType(),
    minHeight: 112,
    maxHeight: 220,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.sm,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    backgroundColor: tokens.bg.surface,
    textAlignVertical: "top",
  },
  meta: { flexDirection: "row", alignItems: "flex-start", gap: tokens.space.md },
  metaText: { flex: 1, minWidth: 0 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: tokens.space.sm },
});
