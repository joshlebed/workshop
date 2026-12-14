// One reading surface for both sides of a feedback thread. Only the original
// feedback and public replies belong here. Triage and notes stay in the queue.
import {
  FEEDBACK_MAX_IMAGES,
  PLAYER_MESSAGE_MAX_LENGTH,
  type PlayerMessage,
} from "@workshop/shared/feedback";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { bodyType, glow, IconButton, PixelIcon, Text, tokens } from "../theme";
import { ToastOverlay } from "../theme/Toast";
import { Bubble } from "./Bubble";
import { DraftThumbnails, type FeedbackImages } from "./FeedbackImages";
import { ImageDropZone } from "./ImageDropZone";
import { PhotoViewer } from "./PhotoViewer";
import { canSendReply } from "./threads";
import { type Original, posts, timeline } from "./timeline";
import { useMessageComposer } from "./useMessageComposer";

interface ConversationProps {
  header: (tools: ReactNode) => ReactNode;
  sendErrorAction?: ReactNode;
  original: Original | null;
  messages: readonly PlayerMessage[];
  player: { id: string; displayName: string | null };
  admin?: boolean;
  disabled?: boolean;
  recipient?: string;
  readOnly?: boolean;
  matchId?: string | undefined;
  canReply: boolean;
  sending: boolean;
  sendError: string | null;
  attachments?: FeedbackImages | undefined;
  draft: string;
  onDraft: (text: string) => void;
  onSend: () => void;
}

export function Conversation({
  header,
  sendErrorAction,
  original,
  messages,
  player,
  admin = false,
  disabled,
  recipient,
  readOnly,
  matchId,
  sendError,
  canReply,
  sending,
  attachments,
  draft,
  onDraft,
  onSend,
}: ConversationProps) {
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  const { rows, photos } = useMemo(() => timeline(posts(original, messages)), [original, messages]);
  const [photo, setPhoto] = useState<number | null>(null);
  const [search, setSearch] = useState<string | null>(null);
  const [result, setResult] = useState(0);
  const term = search?.trim().toLowerCase();
  const matches = term
    ? rows.filter(({ message }) => message.body.toLowerCase().includes(term))
    : [];
  const [anchor, setAnchor] = useState(matchId);
  useEffect(() => {
    setSearch(null);
    setAnchor(matchId);
  }, [matchId]);
  const target = search === null ? anchor : matches[result]?.message.id;

  const positions = useRef(new Map<string, number>());
  const follow = useRef(!target);
  const contentHeight = useRef(0);
  const viewportHeight = useRef(0);
  const [away, setAway] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const latest = rows.at(-1)?.message;
  const previous = useRef(latest?.id);
  useEffect(() => {
    if (latest && latest.id !== previous.current && !follow.current && latest.fromAdmin !== admin)
      setUnseen(true);
    previous.current = latest?.id;
  }, [latest, admin]);

  const showLatest = () => {
    if (follow.current) scroll.current?.scrollToEnd({ animated: false });
  };
  const goToEnd = (animated: boolean) => {
    follow.current = true;
    setUnseen(false);
    setAway(false);
    setAnchor(undefined);
    setSearch(null);
    scroll.current?.scrollToEnd({ animated });
  };
  const jump = useCallback((id: string) => {
    const y = positions.current.get(id);
    if (y === undefined || !viewportHeight.current || !contentHeight.current) return;
    // At the very top a jump may not emit a scroll event.
    const top = Math.max(0, y - 16);
    follow.current = contentHeight.current - viewportHeight.current - top < 48;
    setAway(!follow.current);
    scroll.current?.scrollTo({ y: top, animated: false });
  }, []);
  useEffect(() => {
    if (target) jump(target);
  }, [jump, target]);
  const prefix = admin ? "admin-feedback" : "my-feedback";
  const tools = (
    <>
      {photos.length > 0 && (
        <IconButton
          accessibilityLabel="Conversation photos"
          onPress={() => setPhoto(photos.length - 1)}
        >
          <PixelIcon name="image" />
        </IconButton>
      )}
      <IconButton
        accessibilityLabel="Search conversation"
        onPress={() => {
          setAnchor(undefined);
          setSearch(search === null ? "" : null);
          setResult(0);
        }}
      >
        <PixelIcon
          name="search"
          color={search === null ? tokens.text.secondary : tokens.neon.pink}
        />
      </IconButton>
    </>
  );
  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={insets.top}
    >
      {header(tools)}
      {search !== null && (
        <View style={styles.search}>
          <TextInput
            value={search}
            onChangeText={(value) => {
              setSearch(value);
              setResult(0);
            }}
            autoFocus
            onKeyPress={(e) => {
              if (e.nativeEvent.key === "Escape") setSearch(null);
            }}
            placeholder="Find a message"
            accessibilityLabel="Find a message"
            placeholderTextColor={tokens.text.secondary}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={() => {
              if (matches.length) setResult((result + 1) % matches.length);
            }}
            returnKeyType="search"
            submitBehavior="submit"
          />
          {!!term && (
            <Text variant="label" tone="secondary" accessibilityLiveRegion="polite">
              {matches.length ? `${result + 1} of ${matches.length}` : "No results"}
            </Text>
          )}
          <IconButton
            accessibilityLabel="Previous match"
            disabled={!result}
            onPress={() => setResult(result - 1)}
          >
            <PixelIcon name="chevron-up" />
          </IconButton>
          <IconButton
            accessibilityLabel="Next match"
            disabled={result + 1 >= matches.length}
            onPress={() => setResult(result + 1)}
          >
            <PixelIcon name="chevron-down" />
          </IconButton>
          <IconButton accessibilityLabel="Close search" onPress={() => setSearch(null)}>
            <PixelIcon name="close" />
          </IconButton>
        </View>
      )}
      <ImageDropZone
        style={styles.flex}
        attachments={sending || !canReply || readOnly ? undefined : attachments}
      >
        <View style={styles.flex}>
          <ScrollView
            ref={scroll}
            testID={`${prefix}-thread`}
            style={styles.flex}
            contentContainerStyle={styles.posts}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={(_, h) => {
              const first = !contentHeight.current;
              contentHeight.current = h;
              if (first && target) jump(target);
              else showLatest();
            }}
            onLayout={(e) => {
              const first = !viewportHeight.current;
              viewportHeight.current = e.nativeEvent.layout.height;
              if (first && target) jump(target);
              else showLatest();
            }}
            scrollEventThrottle={32}
            onScroll={({ nativeEvent: e }) => {
              const distance =
                e.contentSize.height - e.layoutMeasurement.height - e.contentOffset.y;
              follow.current = distance < 48;
              setAway(!follow.current);
              if (follow.current) setUnseen(false);
            }}
          >
            {rows.map((row) => {
              const { message } = row;
              return (
                <View
                  key={message.id}
                  onLayout={(e) => {
                    const first = !positions.current.has(message.id);
                    positions.current.set(message.id, e.nativeEvent.layout.y);
                    if (first && message.id === target) jump(message.id);
                  }}
                >
                  <Bubble
                    row={row}
                    admin={admin}
                    player={player}
                    highlighted={target === message.id}
                    openPhoto={setPhoto}
                    testID={`${prefix}-${message.id === original?.id ? "original" : message.fromAdmin ? "team-message" : "my-message"}`}
                  />
                </View>
              );
            })}
          </ScrollView>
          {(away || unseen) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Jump to latest"
              onPress={() => goToEnd(true)}
              style={styles.latest}
            >
              {unseen && (
                <Text variant="label" accessibilityLiveRegion="polite">
                  New messages
                </Text>
              )}
              <PixelIcon name="chevron-down" color={tokens.neon.pinkTint} />
            </Pressable>
          )}
        </View>
        {photo !== null && <PhotoViewer photos={photos} index={photo} select={setPhoto} />}
        {admin && <ToastOverlay />}
        {!readOnly && (
          <View
            style={[styles.footer, { paddingBottom: Math.max(insets.bottom, tokens.space.md) }]}
          >
            {canReply ? (
              <>
                {admin && (
                  <Text variant="caption" tone="secondary">
                    Private reply to {recipient ?? player.displayName}. Push if enabled.
                  </Text>
                )}
                {sendError && (
                  <>
                    <Text variant="label" tone="danger" accessibilityRole="alert">
                      {sendError}
                    </Text>
                    {sendErrorAction}
                  </>
                )}
                {attachments && <DraftThumbnails attachments={attachments} disabled={sending} />}
                <Composer
                  attachments={attachments}
                  admin={admin}
                  disabled={disabled}
                  prefix={prefix}
                  draft={draft}
                  sending={sending}
                  onDraft={onDraft}
                  onSend={() => {
                    goToEnd(false);
                    onSend();
                  }}
                />
              </>
            ) : (
              <Text tone="secondary" style={styles.waiting}>
                You can reply once HighScore responds.
              </Text>
            )}
          </View>
        )}
      </ImageDropZone>
    </KeyboardAvoidingView>
  );
}

function Composer({
  admin,
  disabled,
  prefix,
  attachments,
  draft,
  sending,
  onDraft,
  onSend,
}: Pick<
  ConversationProps,
  "attachments" | "admin" | "disabled" | "draft" | "sending" | "onDraft" | "onSend"
> & {
  prefix: string;
}) {
  const [focused, setFocused] = useState(false);
  const ready =
    canSendReply(draft, attachments?.imageKeys.length) &&
    !attachments?.busy &&
    !sending &&
    !disabled;
  const { ref, onKeyPress, desktop } = useMessageComposer(sending, () => {
    if (ready) onSend();
  });
  const placeholder = admin ? "Reply as HighScore" : "Reply to HighScore";
  const remaining = PLAYER_MESSAGE_MAX_LENGTH - draft.length;
  return (
    // The focus glow adds a shadow. Keep the native parent stable or Fabric
    // can reparent the input and dismiss the iOS keyboard on the first tap.
    <>
      <View collapsable={false} style={[styles.composer, focused && styles.focus]}>
        {attachments && (
          <IconButton
            accessibilityLabel="Add image"
            onPress={() => attachments.addImages()}
            disabled={
              sending || attachments.picking || attachments.images.length >= FEEDBACK_MAX_IMAGES
            }
            style={styles.icon}
            testID={`${prefix}-reply-add-image`}
          >
            {attachments.picking ? (
              <ActivityIndicator color={tokens.neon.pink} />
            ) : (
              <PixelIcon name="image" color={tokens.text.secondary} />
            )}
          </IconButton>
        )}
        <TextInput
          ref={ref}
          onKeyPress={onKeyPress}
          value={draft}
          onChangeText={onDraft}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={placeholder}
          accessibilityHint={desktop ? "Enter to send, Shift+Enter for a new line" : undefined}
          placeholderTextColor={tokens.text.secondary}
          accessibilityLabel={placeholder}
          multiline
          keyboardAppearance="dark"
          numberOfLines={Platform.OS === "web" ? 1 : undefined}
          maxLength={PLAYER_MESSAGE_MAX_LENGTH}
          editable={!sending}
          style={[styles.input, attachments && { paddingLeft: 0 }]}
          testID={`${prefix}-reply-input`}
        />
        {remaining <= 100 && (
          <Text
            variant="caption"
            tone="secondary"
            style={styles.counter}
            accessibilityLabel={`${remaining} characters left`}
          >
            {remaining}
          </Text>
        )}
        <IconButton
          accessibilityLabel="Send reply"
          onPress={onSend}
          disabled={!ready}
          style={styles.icon}
          testID={`${prefix}-reply-send`}
        >
          {sending ? (
            <ActivityIndicator color={tokens.neon.pink} />
          ) : (
            <View style={[styles.arrow, ready && styles.ready]}>
              <PixelIcon
                name="arrow-right"
                color={ready ? tokens.text.onAccent : tokens.text.primary}
              />
            </View>
          )}
        </IconButton>
      </View>
      {desktop && (
        <Text variant="caption" tone="secondary" style={{ textAlign: "right" }}>
          {attachments && !draft ? "Paste or drop photos  ·  " : ""}Enter to send · Shift + Enter
          for a new line
        </Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  posts: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 16,
    gap: 4,
    width: "100%",
    maxWidth: 800,
    alignSelf: "center",
  },
  latest: {
    position: "absolute",
    bottom: 12,
    right: 16,
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 10,
    backgroundColor: tokens.bg.raised,
    borderColor: tokens.border.default,
    borderWidth: tokens.bezel,
    borderRadius: tokens.radius.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    justifyContent: "center",
  },
  search: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: tokens.bg.elevated,
    paddingRight: 4,
  },
  footer: {
    paddingHorizontal: tokens.space.lg,
    paddingTop: tokens.space.md,
    gap: tokens.space.sm,
    width: "100%",
    maxWidth: 800,
    alignSelf: "center",
  },
  waiting: { textAlign: "center", fontSize: 14, paddingVertical: tokens.space.sm },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.bg.elevated,
  },
  focus: { borderColor: tokens.neon.pink, ...glow(tokens.neon.pinkGlow, 8) },
  input: {
    ...bodyType(),
    flex: 1,
    minWidth: 0,
    fontSize: tokens.font.size.md,
    lineHeight: 22,
    color: tokens.text.primary,
    paddingLeft: tokens.space.md,
    paddingRight: tokens.space.sm,
    paddingVertical: 11,
    minHeight: 44,
    maxHeight: 144,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none", fieldSizing: "content" } as object) : {}),
  },
  counter: { marginBottom: tokens.space.md },
  icon: { width: 46, height: 46 },
  arrow: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
    transform: [{ rotate: "-90deg" }],
    backgroundColor: tokens.border.default,
  },
  ready: { backgroundColor: tokens.neon.pink },
});
