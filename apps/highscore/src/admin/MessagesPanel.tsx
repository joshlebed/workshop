// The admin dashboard's Messages section (`/admin?tab=messages&user=<id>`):
// write to one player as HighScore. The message lands in the player's inbox
// and in "Messages from HighScore" on their feedback page, and is pushed to
// every device they registered; they can answer there, and their answers show
// here. Left: find a player, and the conversations so far (newest first, "They
// replied" when the player wrote last). Right: the open conversation and the
// box to write in. Backed by `/v1/admin/messages*` (real-admin gate). Replies
// to a feedback row are written in the Feedback tab instead.
//
// OPERATOR ONLY, BY HAND: Send pushes to a real person's phone. No agent,
// automation, script or job sends through this (docs/push-runbook.md).

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import type {
  AdminConversationResponse,
  AdminMessageUser,
  TeamMessageDelivery,
} from "@workshop/shared/feedback";
import { PLAYER_MESSAGE_MAX_LENGTH } from "@workshop/shared/feedback";
import { formatRelative } from "@workshop/ui";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";
import {
  adminMessagesQueryKey,
  fetchAdminConversation,
  fetchAdminConversations,
  searchAdminMessageUsers,
  sendAdminMessage,
} from "../api/feedback";
import { useMessageComposer } from "../feedback/useMessageComposer";
import { useAuth } from "../hooks/useAuth";
import { Button, bodyType, Card, Text, tokens, useToast } from "../theme";
import { useAdminContentWidth } from "./parts";

const SEARCH_DEBOUNCE_MS = 250;
const WIDE_BREAKPOINT = 900;

export function messageUserName(user: Pick<AdminMessageUser, "displayName" | "email" | "id">) {
  return user.displayName?.trim() || user.email || user.id.slice(0, 8);
}

/** The line under a player's name: how a message reaches them. */
export function devicesLabel(devices: number): string {
  if (devices === 0) return "No device: inbox only";
  return devices === 1 ? "1 device: inbox + push" : `${devices} devices: inbox + push`;
}

/** The toast after a send: it is in their inbox either way. */
export function messageDeliveryLabel(delivery: TeamMessageDelivery): string {
  if (delivery.pushed) return "Sent and pushed";
  if (delivery.devices === 0) return "Sent to their inbox (no device for push)";
  return "Sent to their inbox (the push didn't go through)";
}

interface Props {
  /** The open conversation, from `?user=`. */
  userId: string | null;
  onSelect: (userId: string | null) => void;
}

export function MessagesPanel({ userId, onSelect }: Props) {
  const { token, user } = useAuth();
  const wide = useAdminContentWidth() >= WIDE_BREAKPOINT;
  const enabled = Boolean(user?.isAdmin && token);

  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [search]);

  const users = useQuery({
    queryKey: [...adminMessagesQueryKey, "users", debounced],
    queryFn: () => searchAdminMessageUsers(token, debounced),
    enabled: enabled && debounced.length > 0,
    placeholderData: keepPreviousData,
  });
  const conversations = useQuery({
    queryKey: [...adminMessagesQueryKey, "list"],
    queryFn: () => fetchAdminConversations(token),
    enabled,
  });

  const pickCard = (
    <Card style={[styles.card, wide && styles.side]} testID="admin-messages-pick">
      <Text variant="label">Write to a player</Text>
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Find a player by name or email"
        placeholderTextColor={tokens.text.secondary}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Find a player"
        style={styles.input}
        testID="admin-messages-search"
      />
      {debounced ? (
        <View testID="admin-messages-results">
          {(users.data?.users ?? []).map((u) => (
            <PersonRow
              key={u.id}
              title={messageUserName(u)}
              subtitle={[u.email, devicesLabel(u.devices)].filter(Boolean).join(" · ")}
              selected={u.id === userId}
              onPress={() => {
                onSelect(u.id);
                setSearch("");
              }}
              testID={`admin-messages-result-${u.id}`}
            />
          ))}
          {users.data && users.data.users.length === 0 ? (
            <Text variant="caption" tone="muted">
              Nobody matches.
            </Text>
          ) : null}
        </View>
      ) : null}

      <Text variant="label" style={styles.listLabel}>
        Conversations
      </Text>
      {conversations.isPending ? (
        <ActivityIndicator color={tokens.accent.default} />
      ) : conversations.isError ? (
        <Text variant="caption" tone="danger">
          {errorMessage(conversations.error, "Couldn't load conversations.")}
        </Text>
      ) : conversations.data.conversations.length === 0 ? (
        <Text variant="caption" tone="muted" testID="admin-messages-none">
          No messages yet. Find a player above to write the first one.
        </Text>
      ) : (
        <View testID="admin-messages-list">
          {conversations.data.conversations.map((c) => (
            <PersonRow
              key={c.user.id}
              title={messageUserName(c.user)}
              subtitle={`${c.lastMessage.fromAdmin ? "You: " : ""}${c.lastMessage.body.replace(/\s+/g, " ")}`}
              badge={c.lastMessage.fromAdmin ? null : "They replied"}
              time={formatRelative(c.lastMessage.createdAt)}
              selected={c.user.id === userId}
              onPress={() => onSelect(c.user.id)}
              testID={`admin-messages-conversation-${c.user.id}`}
            />
          ))}
        </View>
      )}
    </Card>
  );

  return (
    <View style={[styles.panel, wide && styles.panelWide]} testID="admin-messages">
      {pickCard}
      <Card style={[styles.card, wide && styles.main]} testID="admin-messages-conversation">
        {userId ? (
          <Conversation key={userId} userId={userId} onClose={() => onSelect(null)} />
        ) : (
          <Text tone="secondary">
            Pick a player to write to. They get it in their inbox, as a push on their phone when
            they have one, and under Feedback on their Profile page, where they can answer.
          </Text>
        )}
      </Card>
    </View>
  );
}

function Conversation({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [draft, setDraft] = useState("");
  const key = [...adminMessagesQueryKey, "user", userId] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchAdminConversation(token, userId),
    enabled: Boolean(token),
  });

  const send = useMutation({
    mutationFn: (body: string) => sendAdminMessage(token, userId, body),
    onSuccess: ({ conversation, delivery }) => {
      setDraft("");
      queryClient.setQueryData<AdminConversationResponse>(key, conversation);
      void queryClient.invalidateQueries({ queryKey: [...adminMessagesQueryKey, "list"] });
      showToast({ message: messageDeliveryLabel(delivery), tone: "success" });
    },
    onError: (e) =>
      showToast({ message: errorMessage(e, "Couldn't send that message."), tone: "danger" }),
  });

  const canSend = draft.trim().length > 0 && !send.isPending;
  const submit = () => {
    if (canSend) send.mutate(draft.trim());
  };
  const { ref, onKeyPress } = useMessageComposer(send.isPending, submit);
  if (query.isPending) return <ActivityIndicator color={tokens.accent.default} />;
  if (query.isError) {
    return (
      <View style={styles.gap}>
        <Text tone="secondary">{errorMessage(query.error, "Couldn't load that player.")}</Text>
        <Button label="Close" variant="ghost" onPress={onClose} />
      </View>
    );
  }
  const { user, messages } = query.data;

  return (
    <View style={styles.gap}>
      <View style={styles.headRow}>
        <View style={styles.flex}>
          <Text variant="label" numberOfLines={1}>
            {messageUserName(user)}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {[user.email, devicesLabel(user.devices)].filter(Boolean).join(" · ")}
          </Text>
        </View>
        <Button label="Close" variant="ghost" onPress={onClose} />
      </View>

      {messages.length === 0 ? (
        <Text variant="caption" tone="muted">
          Nothing sent to {messageUserName(user)} yet.
        </Text>
      ) : (
        <View style={styles.thread} testID="admin-messages-thread">
          {messages.map((m) => (
            <View key={m.id} style={[styles.message, m.fromAdmin ? styles.messageTeam : null]}>
              <Text variant="caption" tone={m.fromAdmin ? "spotlight" : "muted"}>
                {m.fromAdmin ? "HighScore" : messageUserName(user)} · {formatRelative(m.createdAt)}
              </Text>
              <Text selectable>{m.body}</Text>
            </View>
          ))}
        </View>
      )}

      <TextInput
        ref={ref}
        onKeyPress={onKeyPress}
        value={draft}
        onChangeText={setDraft}
        placeholder={`Message ${messageUserName(user)} as HighScore`}
        placeholderTextColor={tokens.text.secondary}
        accessibilityLabel="Message"
        multiline
        maxLength={PLAYER_MESSAGE_MAX_LENGTH}
        editable={!send.isPending}
        style={[styles.input, styles.compose]}
        testID="admin-messages-compose"
      />
      <View style={styles.sendRow}>
        <Text variant="caption" tone="muted" style={styles.flex}>
          Sends now: their inbox{user.devices > 0 ? " and a push to their phone" : ""}.
        </Text>
        <Button
          label="Send"
          onPress={submit}
          disabled={!canSend}
          loading={send.isPending}
          testID="admin-messages-send"
        />
      </View>
    </View>
  );
}

function PersonRow({
  title,
  subtitle,
  badge,
  time,
  selected,
  onPress,
  testID,
}: {
  title: string;
  subtitle: string;
  badge?: string | null;
  time?: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        (pressed || hovered || selected) && styles.rowActive,
      ]}
    >
      <View style={styles.flex}>
        <View style={styles.rowHead}>
          <Text variant="label" numberOfLines={1} style={styles.flex}>
            {title}
          </Text>
          {badge ? (
            <Text variant="caption" tone="spotlight">
              {badge}
            </Text>
          ) : null}
          {time ? (
            <Text variant="caption" tone="muted">
              {time}
            </Text>
          ) : null}
        </View>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { gap: tokens.space.lg, width: "100%" },
  panelWide: { flexDirection: "row", alignItems: "flex-start" },
  card: { gap: tokens.space.md },
  side: { width: 340 },
  main: { flex: 1, minWidth: 0 },
  gap: { gap: tokens.space.md },
  flex: { flex: 1, minWidth: 0 },
  listLabel: { marginTop: tokens.space.sm },
  input: {
    ...bodyType(),
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.sm,
    backgroundColor: tokens.bg.elevated,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
  },
  compose: { minHeight: 88, textAlignVertical: "top" },
  row: {
    paddingVertical: tokens.space.sm,
    paddingHorizontal: tokens.space.sm,
    marginHorizontal: -tokens.space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tokens.border.default,
  },
  rowActive: { backgroundColor: tokens.bg.surface },
  rowHead: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  headRow: { flexDirection: "row", alignItems: "center", gap: tokens.space.md },
  thread: {
    gap: tokens.space.sm,
    paddingLeft: tokens.space.md,
    borderLeftWidth: 2,
    borderLeftColor: tokens.border.default,
  },
  message: { gap: 2 },
  messageTeam: { paddingLeft: tokens.space.md },
  sendRow: { flexDirection: "row", alignItems: "center", gap: tokens.space.md },
});
