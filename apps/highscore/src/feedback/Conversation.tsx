// One reading surface for both sides of a feedback thread. Only the original
// feedback and public replies belong here. Triage and notes stay in the queue.
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import {
  FEEDBACK_MAX_IMAGES,
  PLAYER_MESSAGE_MAX_LENGTH,
  type PlayerMessage,
} from "@workshop/shared/feedback";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { type ReactNode, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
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
import { BrandIcon } from "../components/BrandIcon";
import { Avatar, bodyType, glow, IconButton, PixelIcon, Text, tokens } from "../theme";
import { ToastOverlay } from "../theme/Toast";
import { DraftThumbnails, type FeedbackImages } from "./FeedbackImages";
import { canSendReply, teamAuthorName } from "./threads";
import { useAdminComposer } from "./useAdminComposer";

type Post = {
  body: string;
  createdAt: string;
  images?: string[];
  /** A team message's admin; see `PlayerMessage.adminName`. */
  adminName?: string | null;
};

export function Attachments({ images }: { images: string[] | undefined }) {
  if (!images?.length) return null;
  return (
    <View style={styles.images}>
      {images.map((url, i) => (
        <Pressable
          key={url}
          accessibilityRole="link"
          accessibilityLabel={`Open image ${i + 1}`}
          onPress={() => openExternalUrl(url)}
        >
          <Image source={{ uri: url }} style={styles.image} accessibilityIgnoresInvertColors />
        </Pressable>
      ))}
    </View>
  );
}

interface ConversationProps {
  header: ReactNode;
  sendErrorAction?: ReactNode;
  original: Post | null;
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
  const followLatest = useRef(messages.length > 0 && !matchId);
  const jumped = useRef<string | undefined>(undefined);
  const showLatest = () => {
    if (followLatest.current) scroll.current?.scrollToEnd({ animated: false });
  };
  const prefix = admin ? "admin-feedback" : "my-feedback";
  const playerName = admin ? player.displayName || "Player" : "You";
  const post = (message: Post, team: boolean, testID: string) => (
    <View style={styles.post} testID={testID}>
      {team ? (
        <BrandIcon size={32} />
      ) : (
        <Avatar name={player.displayName} imageUrl={userAvatarImageUrl(player.id)} />
      )}
      <View style={styles.flex}>
        <View style={styles.byline}>
          <Text numberOfLines={1} style={styles.author}>
            {team ? teamAuthorName(message.adminName) : playerName}
          </Text>
          <Text variant="label" tone="muted">
            {formatRelative(message.createdAt)}
          </Text>
        </View>
        {message.body ? (
          <Text selectable style={styles.prose}>
            {message.body}
          </Text>
        ) : !message.images?.length ? (
          <Text tone="secondary">Image unavailable</Text>
        ) : null}
        <Attachments images={message.images} />
      </View>
    </View>
  );
  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={insets.top}
    >
      {header}
      <ScrollView
        ref={scroll}
        testID={`${prefix}-thread`}
        style={styles.flex}
        contentContainerStyle={styles.posts}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={showLatest}
        onLayout={showLatest}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent: e }) => {
          followLatest.current =
            e.contentSize.height - e.layoutMeasurement.height - e.contentOffset.y < 48;
        }}
      >
        {original && post(original, false, `${prefix}-original`)}
        {messages.map((message) => (
          <View
            key={message.id}
            style={message.id === matchId ? { backgroundColor: tokens.bg.raised } : undefined}
            onLayout={
              message.id === matchId
                ? (e) => {
                    if (jumped.current === matchId) return;
                    jumped.current = matchId;
                    scroll.current?.scrollTo({
                      y: Math.max(0, e.nativeEvent.layout.y - 12),
                      animated: false,
                    });
                  }
                : undefined
            }
          >
            {post(
              message,
              message.fromAdmin,
              `${prefix}-${message.fromAdmin ? "team" : "my"}-message`,
            )}
          </View>
        ))}
      </ScrollView>
      {admin && <ToastOverlay />}
      {!readOnly && (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, tokens.space.md) }]}>
          {canReply ? (
            <>
              {admin && (
                <Text variant="caption" tone="secondary">
                  Private reply to {recipient ?? playerName}. Inbox and push if enabled.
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
                  followLatest.current = true;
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
  const { ref, onKeyPress, desktop } = useAdminComposer(!!admin, sending, () => {
    if (ready) onSend();
  });
  const placeholder = admin ? "Reply as HighScore" : "Reply to HighScore";
  const remaining = PLAYER_MESSAGE_MAX_LENGTH - draft.length;
  return (
    // The focus glow adds a shadow. Keep the native parent stable or Fabric
    // can reparent the input and dismiss the iOS keyboard on the first tap.
    <View collapsable={false} style={[styles.composer, focused && styles.focus]}>
      {attachments && (
        <IconButton
          accessibilityLabel="Add image"
          onPress={attachments.addImages}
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
        placeholder={
          desktop ? "Reply as HighScore · Enter to send, Shift+Enter for a new line" : placeholder
        }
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
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  posts: {
    paddingHorizontal: tokens.space.lg,
    paddingVertical: tokens.space.xl,
    gap: tokens.space.xl,
  },
  post: { flexDirection: "row", gap: tokens.space.md },
  byline: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: tokens.space.sm,
    marginBottom: tokens.space.xs,
  },
  author: { ...bodyType("semibold"), flexShrink: 1 },
  prose: { lineHeight: 24 },
  images: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: tokens.space.sm,
    marginTop: tokens.space.sm,
  },
  image: {
    width: 76,
    height: 76,
    borderRadius: tokens.radius.sm,
    backgroundColor: tokens.bg.surface,
  },
  footer: {
    paddingHorizontal: tokens.space.lg,
    paddingTop: tokens.space.md,
    gap: tokens.space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.border.default,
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
  icon: { width: 44, height: 44 },
  arrow: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
    transform: [{ rotate: "-90deg" }],
    backgroundColor: tokens.border.default,
  },
  ready: { backgroundColor: tokens.neon.pink },
});
