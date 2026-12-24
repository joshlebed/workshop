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
// a successful send. Every draft (this sheet's, replies', their images) and
// the admin inbox's memory belong to one account (`accountDrafts.ts`): a
// different signed-in account starts from fresh ones, without remounting
// anything below the provider.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FEEDBACK_MAX_IMAGES, FEEDBACK_MAX_LENGTH } from "@workshop/shared/feedback";
import type { Report } from "@workshop/shared/feedbackDesk";
import { useRouter, useSegments } from "expo-router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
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
import { BUILD_INFO } from "../lib/buildInfo";
import { buildFeedbackFields } from "../lib/buildInfoModel";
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
import { type AccountDrafts, accountDraftsFor, makeAccountDrafts } from "./accountDrafts";
import { DraftThumbnails, useFeedbackImages } from "./FeedbackImages";
import { ImageDropZone } from "./ImageDropZone";
import { feedbackThreadHref } from "./threads";

/** Longest a send may take before it counts as failed and the box unlocks. */
const SEND_TIMEOUT_MS = 15_000;

const OpenFeedbackContext = createContext<((context: FeedbackContext) => void) | null>(null);
const AccountDraftsContext = createContext<AccountDrafts | null>(null);

function useAccountDraftsContext(): AccountDrafts {
  const account = useContext(AccountDraftsContext);
  if (!account) throw new Error("Missing FeedbackProvider");
  return account;
}

/**
 * The drafts for `userId`: the same object for as long as the account stays,
 * a fresh one the render it changes. Adjusted during render (not in an
 * effect) so no frame shows one account's drafts to another.
 */
function useAccountDrafts(userId: string | null): AccountDrafts {
  const [account, setAccount] = useState(() => makeAccountDrafts(userId));
  const next = accountDraftsFor(account, userId);
  if (next !== account) setAccount(next);
  return next;
}

export function useReplyImages(id: string) {
  return useFeedbackImages(useAccountDraftsContext().replyImages(id));
}

// URL pushes remount the focused admin screen on web. Restore the list for
// the same account and search, without persisting private queries to disk.
export function useInboxMemory(key: string) {
  const { inbox } = useAccountDraftsContext();
  return useMemo(
    () => ({
      key,
      restore: true,
      get batch() {
        return inbox.batch(key);
      },
      set batch(rows: Report[] | null) {
        inbox.setBatch(key, rows);
      },
      get y() {
        return inbox.offset(key);
      },
      set y(n: number) {
        inbox.setOffset(key, n);
      },
    }),
    [key, inbox],
  );
}
export function useReplyDraft(id: string) {
  const store = useAccountDraftsContext().reply(id);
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
  const account = useAccountDrafts(user?.id ?? null);
  // Non-null while the sheet is open, for the account that opened it: a
  // different account sees it closed. `snapshot` keeps the content rendered
  // through the exit animation.
  const [opened, setOpened] = useState<{
    account: AccountDrafts;
    context: FeedbackContext;
  } | null>(null);
  const open = opened?.account === account ? opened.context : null;
  const [snapshot, setSnapshot] = useState<FeedbackContext | null>(null);
  const { sheet } = account;
  const draft = useSyncExternalStore(sheet.subscribe, sheet.read, sheet.read);
  // Whether the caret was moved to the end of a restored draft for this open.
  const caretPlaced = useRef(false);
  // Set once a send succeeds, until the next open. iOS applies a pending
  // autocorrection when Send is tapped and again as the keyboard goes away;
  // either can arrive as a text change after the draft was cleared, and
  // would come back as a stray draft.
  const sent = useRef(false);

  const attachments = useFeedbackImages(account.sheetImages);
  const { images, picking, addImages, busy, imageKeys } = attachments;
  // Read by a send that finishes after the account changed.
  const currentAccount = useRef(account);
  useLayoutEffect(() => {
    currentAccount.current = account;
  }, [account]);

  const openFeedback = useCallback(
    (context: FeedbackContext) => {
      caretPlaced.current = false;
      sent.current = false;
      setSnapshot(context);
      setOpened({ account, context });
    },
    [account],
  );

  const mutation = useMutation({
    mutationFn: async (input: {
      body: string;
      context: FeedbackContext;
      imageKeys: string[];
      account: AccountDrafts;
    }) => {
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
            ...buildFeedbackFields(BUILD_INFO),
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
      // Only the sender's drafts: the account may have changed since.
      input.account.sheet.write("");
      input.account.sheetImages.clear();
      // Late completions must leave the next user's text input and toasts alone.
      if (input.account !== currentAccount.current) return;
      sent.current = true;
      setOpened((current) => (current?.account === input.account ? null : current));
      // The You page's Feedback group and the feedback page list it now.
      void queryClient.invalidateQueries({ queryKey: myFeedbackQueryKey });
      // Keep games undisturbed. Inside Feedback, go straight to the new chat.
      // During impersonation the report belongs to the real admin, and after
      // an account change the chat belongs to someone else.
      if (input.context.screen === "/feedback" && !impersonation)
        router.push(feedbackThreadHref(feedbackId));
      else showToast({ message: FEEDBACK_SENT_MESSAGE, tone: "success" });
    },
    onError: (error, input) => {
      if (input.account !== currentAccount.current) return;
      showToast({ message: feedbackSendErrorMessage(error), tone: "danger" });
    },
  });

  // A send out for another account locks nothing here.
  const pending = mutation.isPending && mutation.variables?.account === account;

  // Not while a send is out: the box is locked then, and closing would leave
  // the outcome to land on a sheet that is gone or reopened.
  const close = () => {
    if (!pending) setOpened(null);
  };
  const canSend = canSendFeedback(draft, pending, busy, imageKeys.length) && Boolean(token);
  const submit = () => {
    if (!open || !canSend) return;
    mutation.mutate({
      body: draft.trim(),
      context: open,
      imageKeys,
      account,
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
      <AccountDraftsContext.Provider value={account}>{children}</AccountDraftsContext.Provider>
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
                if (!sent.current) sheet.write(text);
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
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: tokens.space.sm },
  actionsSpacer: { flex: 1 },
  addImage: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs },
});
