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
import { useSegments } from "expo-router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  type TextInputKeyPressEvent,
  View,
} from "react-native";
import { myFeedbackQueryKey, sendFeedback, uploadFeedbackImage } from "../api/feedback";
import { useAuth } from "../hooks/useAuth";
import {
  canSendFeedback,
  FEEDBACK_IMAGE_TOO_LARGE_MESSAGE,
  FEEDBACK_PLACEHOLDER,
  FEEDBACK_SENT_MESSAGE,
  type FeedbackContext,
  type FeedbackScreenContext,
  feedbackCounter,
  feedbackImageErrorMessage,
  feedbackScreen,
  feedbackSendErrorMessage,
} from "../lib/feedback";
import { pickFeedbackImages } from "../lib/feedbackImagePicker";
import { Button, bodyType, PixelIcon, Sheet, Text, tokens, useToast } from "../theme";

/** Longest a send may take before it counts as failed and the box unlocks. */
const SEND_TIMEOUT_MS = 15_000;

/** Side of an attached image's thumbnail in the sheet. */
const THUMB = 56;

interface DraftImage {
  id: number;
  previewUri: string;
  /** Storage key once uploaded; null while the upload is out. */
  key: string | null;
}

const OpenFeedbackContext = createContext<((context: FeedbackContext) => void) | null>(null);

// Reply drafts survive backing out of a conversation. Keep them in memory,
// scoped to the current account, separate from the new-feedback sheet.
const ReplyDraftContext = createContext<Map<string, string> | null>(null);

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
  const [draft, setDraft] = useState(() => drafts.get(id) ?? "");
  return [
    draft,
    (text: string) => {
      if (text) drafts.set(id, text);
      else drafts.delete(id);
      setDraft(text);
    },
  ] as const;
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  // Non-null while the sheet is open; `snapshot` keeps the content rendered
  // through the exit animation.
  const [open, setOpen] = useState<FeedbackContext | null>(null);
  const [snapshot, setSnapshot] = useState<FeedbackContext | null>(null);
  const [draft, setDraft] = useState("");
  // Images picked for this draft. `key` is null while one is still uploading.
  const [images, setImages] = useState<DraftImage[]>([]);
  const [picking, setPicking] = useState(false);
  const nextImageId = useRef(0);
  // Whether the caret was moved to the end of a restored draft for this open.
  const caretPlaced = useRef(false);
  // Set once a send succeeds, until the next open. iOS applies a pending
  // autocorrection when Send is tapped and again as the keyboard goes away;
  // either can arrive as a text change after the draft was cleared, and
  // would come back as a stray draft.
  const sent = useRef(false);

  const userId = user?.id ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: never carry drafts between accounts
  const drafts = useMemo(() => new Map<string, string>(), [userId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scoped to signed-in account
  const memory = useMemo(inboxMemory, [userId]);
  // A draft belongs to the account that typed it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on account change only
  useEffect(() => {
    setDraft("");
    setImages([]);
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
    onSuccess: () => {
      // Nothing can be typed or dismissed while a send is out, so what was
      // sent is the whole draft. Clearing it outright also drops the text
      // change iOS makes when Send is tapped with an autocorrection pending.
      setDraft("");
      setImages([]);
      sent.current = true;
      showToast({ message: FEEDBACK_SENT_MESSAGE, tone: "success" });
      setOpen(null);
      // The You page's Feedback group and the feedback page list it now.
      void queryClient.invalidateQueries({ queryKey: myFeedbackQueryKey });
    },
    onError: (error) => {
      showToast({ message: feedbackSendErrorMessage(error), tone: "danger" });
    },
  });

  const pending = mutation.isPending;
  const uploading = images.some((image) => image.key === null);

  const removeImage = (id: number) =>
    setImages((current) => current.filter((image) => image.id !== id));

  // Pick, show at once, upload each on its own. One that fails is taken back
  // out with a reason; the rest carry on.
  const addImages = async () => {
    const room = FEEDBACK_MAX_IMAGES - images.length;
    if (room <= 0 || picking) return;
    setPicking(true);
    let picked: Awaited<ReturnType<typeof pickFeedbackImages>>;
    try {
      picked = await pickFeedbackImages(room);
    } catch {
      showToast({ message: "Couldn't open your photos", tone: "danger" });
      return;
    } finally {
      setPicking(false);
    }
    if (picked.unreadable > 0) showToast({ message: "Couldn’t open an image", tone: "danger" });
    if (picked.tooLarge > 0) {
      showToast({ message: FEEDBACK_IMAGE_TOO_LARGE_MESSAGE, tone: "danger" });
    }
    for (const image of picked.images) {
      nextImageId.current += 1;
      const id = nextImageId.current;
      setImages((current) =>
        current.length >= FEEDBACK_MAX_IMAGES
          ? current
          : [...current, { id, previewUri: image.previewUri, key: null }],
      );
      uploadFeedbackImage(token, image.dataUrl).then(
        ({ key }) =>
          setImages((current) => current.map((each) => (each.id === id ? { ...each, key } : each))),
        (error) => {
          removeImage(id);
          showToast({ message: feedbackImageErrorMessage(error), tone: "danger" });
        },
      );
    }
  };
  // Not while a send is out: the box is locked then, and closing would leave
  // the outcome to land on a sheet that is gone or reopened.
  const close = () => {
    if (!pending) setOpen(null);
  };
  const canSend = canSendFeedback(draft, pending, picking || uploading) && Boolean(token);
  const submit = () => {
    if (!snapshot || !canSend) return;
    mutation.mutate({
      body: draft.trim(),
      context: snapshot,
      imageKeys: images.flatMap((image) => (image.key ? [image.key] : [])),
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
        <ReplyDraftContext.Provider value={drafts}>{children}</ReplyDraftContext.Provider>
      </InboxMemory.Provider>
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
            {images.length > 0 ? (
              <View style={styles.images} testID="feedback-images">
                {images.map((image) => (
                  <View key={image.id} style={styles.thumb}>
                    <Image
                      source={{ uri: image.previewUri }}
                      style={[styles.thumbImage, image.key === null && styles.thumbUploading]}
                      accessibilityIgnoresInvertColors
                    />
                    {image.key === null ? (
                      <View style={styles.thumbSpinner}>
                        <ActivityIndicator size="small" color={tokens.text.primary} />
                      </View>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Remove image"
                      onPress={() => removeImage(image.id)}
                      disabled={pending}
                      hitSlop={8}
                      style={styles.thumbRemove}
                      testID="feedback-image-remove"
                    >
                      <PixelIcon name="close" size={16} color={tokens.text.primary} />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
            {counter ? (
              <Text variant="caption" tone="muted" style={styles.counter} testID="feedback-counter">
                {counter}
              </Text>
            ) : null}
            <View style={styles.actions}>
              {images.length < FEEDBACK_MAX_IMAGES ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={addImages}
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
  actions: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  actionsSpacer: { flex: 1 },
  addImage: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs },
  images: { flexDirection: "row", gap: tokens.space.md, paddingTop: tokens.space.xs },
  thumb: { width: THUMB, height: THUMB },
  thumbImage: {
    width: THUMB,
    height: THUMB,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  thumbUploading: { opacity: 0.4 },
  thumbSpinner: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  thumbRemove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.elevated,
  },
});
