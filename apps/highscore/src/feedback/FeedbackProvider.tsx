// The in-app Feedback sheet, mounted once at the root. Any screen opens it
// with `useOpenFeedback()`; the floating `FeedbackButton` and the You page's
// "Send feedback" row are the two entry points. One text box, keyboard up on
// open, Send. The words go to `POST /v1/feedback` with where the person was,
// which the sheet does not spell out (the privacy page does). Rules and copy:
// `src/lib/feedback.ts`.
//
// The draft lives here, not in the sheet, so a stray backdrop tap or Cancel
// never loses what someone typed: reopening shows it again. It is cleared on
// a successful send and when the signed-in account changes.

import { useMutation } from "@tanstack/react-query";
import { FEEDBACK_MAX_LENGTH } from "@workshop/shared/feedback";
import { useSegments } from "expo-router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Platform, StyleSheet, TextInput, type TextInputKeyPressEvent, View } from "react-native";
import { sendFeedback } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";
import {
  canSendFeedback,
  FEEDBACK_PLACEHOLDER,
  FEEDBACK_SENT_MESSAGE,
  type FeedbackContext,
  type FeedbackScreenContext,
  feedbackCounter,
  feedbackScreen,
  feedbackSendErrorMessage,
} from "../lib/feedback";
import { Button, bodyType, Sheet, Text, tokens, useToast } from "../theme";

/** Longest a send may take before it counts as failed and the box unlocks. */
const SEND_TIMEOUT_MS = 15_000;

const OpenFeedbackContext = createContext<((context: FeedbackContext) => void) | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const { showToast } = useToast();
  // Non-null while the sheet is open; `snapshot` keeps the content rendered
  // through the exit animation.
  const [open, setOpen] = useState<FeedbackContext | null>(null);
  const [snapshot, setSnapshot] = useState<FeedbackContext | null>(null);
  const [draft, setDraft] = useState("");
  // Whether the caret was moved to the end of a restored draft for this open.
  const caretPlaced = useRef(false);
  // Set once a send succeeds, until the next open. iOS applies a pending
  // autocorrection when Send is tapped and again as the keyboard goes away;
  // either can arrive as a text change after the draft was cleared, and
  // would come back as a stray draft.
  const sent = useRef(false);

  const userId = user?.id ?? null;
  // A draft belongs to the account that typed it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on account change only
  useEffect(() => {
    setDraft("");
    setOpen(null);
  }, [userId]);

  const openFeedback = useCallback((context: FeedbackContext) => {
    caretPlaced.current = false;
    sent.current = false;
    setSnapshot(context);
    setOpen(context);
  }, []);

  const mutation = useMutation({
    mutationFn: async (input: { body: string; context: FeedbackContext }) => {
      // The sheet stays put while a send is out (see `close`), so the request
      // must end on its own.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
      try {
        return await sendFeedback(
          {
            body: input.body,
            screen: input.context.screen,
            ...(input.context.gameId ? { gameId: input.context.gameId } : {}),
            ...(input.context.periodKey ? { periodKey: input.context.periodKey } : {}),
          },
          token,
          controller.signal,
        );
      } finally {
        clearTimeout(timer);
      }
    },
    onSuccess: () => {
      // Nothing can be typed or dismissed while a send is out, so what was
      // sent is the whole draft. Clearing it outright also drops the text
      // change iOS makes when Send is tapped with an autocorrection pending.
      setDraft("");
      sent.current = true;
      showToast({ message: FEEDBACK_SENT_MESSAGE, tone: "success" });
      setOpen(null);
    },
    onError: (error) => {
      showToast({ message: feedbackSendErrorMessage(error), tone: "danger" });
    },
  });

  const pending = mutation.isPending;
  // Not while a send is out: the box is locked then, and closing would leave
  // the outcome to land on a sheet that is gone or reopened.
  const close = () => {
    if (!pending) setOpen(null);
  };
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
              // Uncontrolled: the platform owns the text and this only
              // listens, so nothing here can write over what is being typed.
              // The box mounts with each open, so `defaultValue` is what
              // restores a kept draft.
              defaultValue={draft}
              // A restored draft continues where it left off: caret at the end.
              ref={(input) => {
                if (input && draft.length > 0 && !caretPlaced.current) {
                  caretPlaced.current = true;
                  // Native has `setSelection`; on web the ref is the textarea.
                  const node = input as unknown as {
                    setSelection?: (start: number, end: number) => void;
                    setSelectionRange?: (start: number, end: number) => void;
                  };
                  if (node.setSelection) node.setSelection(draft.length, draft.length);
                  else node.setSelectionRange?.(draft.length, draft.length);
                }
              }}
              onChangeText={(text) => {
                if (!sent.current) setDraft(text);
              }}
              onKeyPress={onKeyPress}
              placeholder={FEEDBACK_PLACEHOLDER}
              placeholderTextColor={tokens.text.secondary}
              accessibilityLabel="Your feedback"
              multiline
              autoFocus
              editable={!pending}
              maxLength={FEEDBACK_MAX_LENGTH}
              style={styles.input}
              testID="feedback-input"
            />
            {counter ? (
              <Text variant="caption" tone="muted" style={styles.counter} testID="feedback-counter">
                {counter}
              </Text>
            ) : null}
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
  counter: { alignSelf: "flex-end" },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: tokens.space.sm },
});
