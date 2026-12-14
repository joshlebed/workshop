// The in-app Feedback sheet, mounted once at the root. Any screen opens it
// with `useOpenFeedback()`; the floating `FeedbackButton`, the You page's
// Help → Feedback row (while nothing has been sent yet) and the feedback
// page's "New" are the entry points. One text box, keyboard up on
// open, Send. The words go to `POST /v1/feedback` with where the person was,
// which the sheet does not spell out (the privacy page does). Rules and copy:
// `src/lib/feedback.ts`.
//
// The draft lives here, not in the sheet, so a stray backdrop tap or Cancel
// never loses what someone typed: reopening shows it again. It is cleared on
// a successful send and when the signed-in account changes.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FEEDBACK_MAX_IMAGES, FEEDBACK_MAX_LENGTH } from "@workshop/shared/feedback";
import type { Report } from "@workshop/shared/feedbackDesk";
import { useRouter, useSegments } from "expo-router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  type TextInputKeyPressEvent,
  View,
} from "react-native";
import { myFeedbackQueryKey, sendFeedback } from "../api/feedback";
import { BrandIcon } from "../components/BrandIcon";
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
import { Button, bodyType, PixelIcon, Sheet, Text, tokens, useToast } from "../theme";
import { DraftThumbnails, makeImageDraft, useFeedbackImages } from "./FeedbackImages";
import { ImageDropZone } from "./ImageDropZone";
import { feedbackThreadHref } from "./threads";

/** Longest a send may take before it counts as failed and the box unlocks. */
const SEND_TIMEOUT_MS = 15_000;

const OpenFeedbackContext = createContext<((context: FeedbackContext) => void) | null>(null);

// Reply drafts survive backing out of a conversation. Keep them in memory,
// scoped to the current account, separate from the new-feedback sheet.
function makeTextDraft() {
  let value = "";
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    write(text: string) {
      value = text;
      for (const listener of listeners) listener();
    },
  };
}
type TextDrafts = Map<string, ReturnType<typeof makeTextDraft>>;
const ReplyDraftContext = createContext<TextDrafts | null>(null);
const ReplyImageContext = createContext<Map<string, ReturnType<typeof makeImageDraft>> | null>(
  null,
);

export function useReplyImages(id: string) {
  const drafts = useContext(ReplyImageContext);
  if (!drafts) throw new Error("Missing FeedbackProvider");
  let draft = drafts.get(id);
  if (!draft) {
    draft = makeImageDraft();
    drafts.set(id, draft);
  }
  return useFeedbackImages(draft);
}

// URL pushes remount the focused admin screen on web. Restore the list for
// the same account and search, without persisting private queries to disk.
function inboxMemory() {
  return {
    offsets: new Map<string, number>(),
    batch: null as { key: string; rows: Report[] } | null,
  };
}
const InboxMemory = createContext<ReturnType<typeof inboxMemory> | null>(null);
export function useInboxMemory(key: string) {
  const memory = useContext(InboxMemory);
  if (!memory) throw new Error("Missing FeedbackProvider");
  const { offsets } = memory;
  return useMemo(
    () => ({
      key,
      restore: true,
      // Keep the original revisions when returning from a bulk tool.
      get batch() {
        return memory.batch?.key === key ? memory.batch.rows : null;
      },
      set batch(rows: Report[] | null) {
        memory.batch = rows ? { key, rows } : null;
      },
      get y() {
        return offsets.get(key) ?? 0;
      },
      set y(n: number) {
        if (offsets.size >= 50) offsets.delete(offsets.keys().next().value ?? "");
        offsets.set(key, n);
      },
    }),
    [key, memory, offsets],
  );
}
export function useReplyDraft(id: string) {
  const drafts = useContext(ReplyDraftContext);
  if (!drafts) throw new Error("useReplyDraft must be used within FeedbackProvider");
  let store = drafts.get(id);
  if (!store) {
    store = makeTextDraft();
    drafts.set(id, store);
  }
  return [useSyncExternalStore(store.subscribe, store.read, store.read), store.write] as const;
}

export function DraftPreview({ id, children }: { id: string; children: ReactNode }) {
  const [draft] = useReplyDraft(id);
  const { images } = useReplyImages(id);
  if (!draft.trim() && !images.length) return children;
  return (
    <Text numberOfLines={1} variant="label" tone="secondary">
      <Text variant="label" style={{ color: tokens.neon.pinkTint }}>
        Draft ·{" "}
      </Text>
      {draft.trim().replace(/\s+/g, " ") ||
        (images.length === 1 ? "Photo" : `${images.length} photos`)}
    </Text>
  );
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { token, user, impersonation } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: never carry drafts between accounts
  const drafts = useMemo<TextDrafts>(() => new Map(), [userId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: isolate uploads on account changes
  const replyImages = useMemo(() => new Map<string, ReturnType<typeof makeImageDraft>>(), [userId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: an old upload can only update its own account's draft
  const sheetImages = useMemo(makeImageDraft, [userId]);
  const attachments = useFeedbackImages(sheetImages);
  const { images, picking, addImages, busy, imageKeys } = attachments;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scoped to signed-in account
  const memory = useMemo(inboxMemory, [userId]);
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
    mutationFn: async (input: { body: string; context: FeedbackContext; imageKeys: string[] }) => {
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
            ...(input.imageKeys.length > 0 ? { imageKeys: input.imageKeys } : {}),
          },
          token,
          controller.signal,
        );
      } finally {
        clearTimeout(timer);
      }
    },
    onSuccess: ({ feedbackId }, input) => {
      // Nothing can be typed or dismissed while a send is out, so what was
      // sent is the whole draft. Clearing it outright also drops the text
      // change iOS makes when Send is tapped with an autocorrection pending.
      setDraft("");
      attachments.clear();
      sent.current = true;
      setOpen(null);
      // The You page's Feedback group and the feedback page list it now.
      void queryClient.invalidateQueries({ queryKey: myFeedbackQueryKey });
      // Keep games undisturbed. Inside Feedback, go straight to the new chat.
      // During impersonation the report belongs to the real admin.
      if (input.context.screen === "/feedback" && !impersonation)
        router.push(feedbackThreadHref(feedbackId));
      else showToast({ message: FEEDBACK_SENT_MESSAGE, tone: "success" });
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
  const canSend = canSendFeedback(draft, pending, busy, imageKeys.length) && Boolean(token);
  const submit = () => {
    if (!snapshot || !canSend) return;
    mutation.mutate({
      body: draft.trim(),
      context: snapshot,
      imageKeys,
    });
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
      <InboxMemory.Provider value={memory}>
        <ReplyImageContext.Provider value={replyImages}>
          <ReplyDraftContext.Provider value={drafts}>{children}</ReplyDraftContext.Provider>
        </ReplyImageContext.Provider>
      </InboxMemory.Provider>
      <Sheet
        visible={open !== null && Boolean(token)}
        onRequestClose={close}
        onClosed={() => setSnapshot(null)}
        testID="feedback-sheet"
      >
        {snapshot ? (
          <ImageDropZone style={styles.content} attachments={pending ? undefined : attachments}>
            <View style={styles.actions}>
              <BrandIcon size={32} />
              <Text variant="heading" numberOfLines={1}>
                New feedback
              </Text>
            </View>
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
            <DraftThumbnails attachments={attachments} disabled={pending} />
            {counter ? (
              <Text variant="caption" tone="muted" style={styles.counter} testID="feedback-counter">
                {counter}
              </Text>
            ) : null}
            <View style={styles.actions}>
              {images.length < FEEDBACK_MAX_IMAGES ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => addImages()}
                  disabled={pending || picking}
                  hitSlop={8}
                  style={styles.addImage}
                  testID="feedback-add-image"
                >
                  <PixelIcon name="image" size={16} color={tokens.text.secondary} />
                  <Text variant="label" tone="secondary">
                    Add image
                  </Text>
                </Pressable>
              ) : null}
              <View style={styles.actionsSpacer} />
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
          </ImageDropZone>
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
    ...(Platform.OS === "web" ? { outlineColor: tokens.neon.pink } : {}),
    textAlignVertical: "top",
  },
  counter: { alignSelf: "flex-end" },
  actions: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  actionsSpacer: { flex: 1 },
  addImage: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs },
});
