// The admin dashboard's Feedback tab (`/admin?tab=feedback`): everything
// people send from the in-app Feedback sheet, for triage. Filter by status,
// sort, set a status (the row then leaves a filtered list, with Undo), keep a
// private note, answer in the app (the thread under the row: the reply lands
// in the sender's inbox and is pushed to their devices, and they can answer
// back), and tick rows to send to a build (`FeedbackBuildCard`). Backed by
// `GET` / `PATCH /v1/admin/feedback` and `POST /v1/admin/feedback/:id/replies`
// (real-admin gate). The text is what app users wrote: it is only ever
// rendered as text.

import { type InfiniteData, useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import type {
  AdminFeedbackItem,
  AdminFeedbackListResponse,
  FeedbackSort,
  FeedbackStatus,
  PlayerMessage,
} from "@workshop/shared/feedback";
import {
  FEEDBACK_BUILD_MAX_ITEMS,
  FEEDBACK_NOTE_MAX_LENGTH,
  FEEDBACK_SORTS,
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_STATUSES,
  PLAYER_MESSAGE_MAX_LENGTH,
} from "@workshop/shared/feedback";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, TextInput, View } from "react-native";
import { adminFeedbackQueryKey, replyToFeedback, updateAdminFeedback } from "../api/feedback";
import { ProfileName } from "../components/ProfileName";
import { useAuth } from "../hooks/useAuth";
import { feedbackScreenLabel } from "../lib/feedback";
import { Button, bodyType, Card, Checkbox, Chip, Text, tokens, useToast } from "../theme";
import { FeedbackBuildCard } from "./FeedbackBuildCard";
import { useAdminFeedbackList } from "./feedbackQuery";

const SORT_LABELS: Record<FeedbackSort, string> = {
  newest: "Newest",
  oldest: "Oldest",
  status: "Status",
  user: "Sender",
};

type Pages = InfiniteData<AdminFeedbackListResponse, number>;

function senderName(item: AdminFeedbackItem): string {
  return item.user.displayName?.trim() || item.user.email || item.user.id.slice(0, 8);
}

/** "Wordle board, 2026-12-06 · iOS 1.3.0": where and on what the sender was. */
export function feedbackWhere(item: AdminFeedbackItem): string {
  const label = item.screen ? feedbackScreenLabel(item.screen, item.game?.title) : null;
  const place = label ?? item.game?.title ?? item.screen;
  const where = place && item.periodKey ? `${place}, ${item.periodKey}` : place;
  const platform =
    item.platform === "ios" ? "iOS" : item.platform === "web" ? "Web" : item.platform;
  const build = [platform, item.appVersion].filter(Boolean).join(" ");
  return [where, build].filter(Boolean).join(" · ");
}

function replyUrl(email: string): string {
  return `mailto:${email}?subject=${encodeURIComponent("Your HighScore feedback")}`;
}

/** The sender answered last: the row waits on the admin. */
export function awaitsTeamReply(messages: readonly PlayerMessage[] | undefined): boolean {
  const last = messages?.at(-1);
  return last !== undefined && !last.fromAdmin;
}

/** What the toast says after a reply: it is in their inbox either way. */
export function deliveryLabel(delivery: { devices: number; pushed: boolean }): string {
  if (delivery.pushed) return "Reply sent and pushed";
  if (delivery.devices === 0) return "Reply sent to their inbox (no device for push)";
  return "Reply sent to their inbox (the push didn't go through)";
}

export function FeedbackPanel() {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [status, setStatus] = useState<FeedbackStatus | null>("new");
  const [sort, setSort] = useState<FeedbackSort>("newest");
  // Rows picked for "send to build". Kept as whole rows so the selection
  // survives a filter or sort change that hides them.
  const [selected, setSelected] = useState<Map<string, AdminFeedbackItem>>(new Map());
  const toggleSelected = (item: AdminFeedbackItem) => {
    if (!selected.has(item.id) && selected.size >= FEEDBACK_BUILD_MAX_ITEMS) {
      showToast({ message: `${FEEDBACK_BUILD_MAX_ITEMS} rows max per task.` });
      return;
    }
    setSelected((prev) => {
      const next = new Map(prev);
      if (!next.delete(item.id)) next.set(item.id, item);
      return next;
    });
  };
  const query = useAdminFeedbackList(status, sort);

  const replaceRow = (saved: AdminFeedbackItem) =>
    queryClient.setQueriesData<Pages>({ queryKey: adminFeedbackQueryKey }, (pages) =>
      pages
        ? {
            ...pages,
            pages: pages.pages.map((page) => ({
              ...page,
              items: page.items.map((item) => (item.id === saved.id ? saved : item)),
            })),
          }
        : pages,
    );

  const reply = useMutation({
    mutationFn: (input: { item: AdminFeedbackItem; body: string }) =>
      replyToFeedback(token, input.item.id, input.body),
    onSuccess: ({ item, delivery }) => {
      replaceRow(item);
      showToast({ message: deliveryLabel(delivery), tone: "success" });
    },
    onError: (e) =>
      showToast({ message: errorMessage(e, "Couldn't send that reply."), tone: "danger" }),
  });

  const update = useMutation({
    mutationFn: (input: {
      item: AdminFeedbackItem;
      status?: FeedbackStatus;
      adminNote?: string | null;
      undo?: boolean;
    }) =>
      updateAdminFeedback(token, input.item.id, {
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.adminNote !== undefined ? { adminNote: input.adminNote } : {}),
      }),
    onSuccess: (saved, input) => {
      // Show the saved row where it is; the refetch below moves it out of a
      // status filter it no longer matches.
      replaceRow(saved);
      void queryClient.invalidateQueries({ queryKey: adminFeedbackQueryKey });
      if (input.status === undefined) {
        showToast({ message: "Note saved", tone: "success" });
        return;
      }
      const previous = input.item.status;
      showToast({
        message: `Marked ${FEEDBACK_STATUS_LABELS[saved.status].toLowerCase()}`,
        tone: "success",
        ...(input.undo || previous === saved.status
          ? {}
          : {
              actionLabel: "Undo",
              onAction: () => update.mutate({ item: saved, status: previous, undo: true }),
            }),
      });
    },
    onError: (e) =>
      showToast({ message: errorMessage(e, "Couldn't save that change."), tone: "danger" }),
  });

  const pages = query.data?.pages ?? [];
  // A row can repeat across pages when the table changes between requests.
  const items = [
    ...new Map(pages.flatMap((page) => page.items).map((item) => [item.id, item])).values(),
  ];
  const counts = pages[pages.length - 1]?.counts;
  const total = counts ? FEEDBACK_STATUSES.reduce((sum, s) => sum + counts[s], 0) : null;
  const savingId = update.isPending ? update.variables.item.id : null;
  const buildAvailable = pages[pages.length - 1]?.buildAvailable ?? false;

  return (
    <View style={styles.panel} testID="admin-feedback">
      <View style={styles.toolbar}>
        <View style={styles.controls} testID="admin-feedback-filters">
          {FEEDBACK_STATUSES.map((s) => (
            <Chip
              key={s}
              label={
                counts ? `${FEEDBACK_STATUS_LABELS[s]} ${counts[s]}` : FEEDBACK_STATUS_LABELS[s]
              }
              selected={status === s}
              onPress={() => setStatus(s)}
              testID={`admin-feedback-filter-${s}`}
            />
          ))}
          <Chip
            label={total !== null ? `All ${total}` : "All"}
            selected={status === null}
            onPress={() => setStatus(null)}
            testID="admin-feedback-filter-all"
          />
        </View>
        <View style={styles.controls} testID="admin-feedback-sorts">
          <Text variant="caption" tone="muted">
            Sort
          </Text>
          {FEEDBACK_SORTS.map((s) => (
            <Chip
              key={s}
              label={SORT_LABELS[s]}
              selected={sort === s}
              onPress={() => setSort(s)}
              testID={`admin-feedback-sort-${s}`}
            />
          ))}
        </View>
      </View>

      <FeedbackBuildCard
        selected={[...selected.values()]}
        available={buildAvailable}
        onRemove={(id) =>
          setSelected((prev) => {
            const next = new Map(prev);
            next.delete(id);
            return next;
          })
        }
        onClear={() => setSelected(new Map())}
      />

      {query.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator color={tokens.accent.default} />
        </View>
      ) : query.isError ? (
        <Card style={styles.card}>
          <Text tone="secondary">{errorMessage(query.error, "Couldn't load feedback.")}</Text>
          <Button label="Retry" variant="secondary" onPress={() => query.refetch()} />
        </Card>
      ) : items.length === 0 ? (
        <Text tone="secondary" style={styles.empty} testID="admin-feedback-empty">
          {status === "new"
            ? "No new feedback. Everything sent so far has been triaged."
            : status
              ? `Nothing marked ${FEEDBACK_STATUS_LABELS[status].toLowerCase()}.`
              : "No feedback yet."}
        </Text>
      ) : (
        <View style={styles.list} testID="admin-feedback-list">
          {items.map((item) => (
            <FeedbackRow
              key={item.id}
              item={item}
              saving={savingId === item.id}
              selected={selected.has(item.id)}
              onSelect={() => toggleSelected(item)}
              onStatus={(next, note) =>
                update.mutate({
                  item,
                  status: next,
                  ...(note !== undefined ? { adminNote: note } : {}),
                })
              }
              onNote={(note) => update.mutate({ item, adminNote: note })}
              replying={reply.isPending && reply.variables.item.id === item.id}
              onReply={(body) => reply.mutateAsync({ item, body }).then(() => undefined)}
            />
          ))}
        </View>
      )}

      {query.hasNextPage ? (
        <Button
          label="Load more"
          variant="secondary"
          onPress={() => query.fetchNextPage()}
          loading={query.isFetchingNextPage}
          testID="admin-feedback-more"
        />
      ) : null}
    </View>
  );
}

function FeedbackRow({
  item,
  saving,
  selected,
  onSelect,
  onStatus,
  onNote,
  replying,
  onReply,
}: {
  item: AdminFeedbackItem;
  saving: boolean;
  selected: boolean;
  onSelect: () => void;
  /** `note` is the row's unsaved note, when there is one, to save with the status. */
  onStatus: (status: FeedbackStatus, note?: string | null) => void;
  onNote: (note: string | null) => void;
  replying: boolean;
  /** Resolves once the reply is stored; rejects (and has toasted) when it was not. */
  onReply: (body: string) => Promise<void>;
}) {
  const saved = item.adminNote ?? "";
  const [note, setNote] = useState(saved);
  // Follow the saved note when it changes underneath (a save landing, another
  // device, a refetch), but never over text typed here since: an edit made
  // while a save was in flight stays, still unsaved.
  const [syncedFrom, setSyncedFrom] = useState(saved);
  if (syncedFrom !== saved) {
    setSyncedFrom(saved);
    if (note.trim() === syncedFrom || note.trim() === saved) setNote(saved);
  }
  const dirty = note.trim() !== saved;
  const where = feedbackWhere(item);
  const email = item.user.email;
  const messages = item.messages ?? [];
  const [replyText, setReplyText] = useState("");
  const replyReady = replyText.trim().length > 0 && !replying;

  return (
    <View style={styles.row} testID={`admin-feedback-row-${item.id}`}>
      <View style={styles.rowHead}>
        <Checkbox
          checked={selected}
          onChange={onSelect}
          accessibilityLabel="Select for a build"
          testID="admin-feedback-select"
        />
        <ProfileName
          userId={item.user.id}
          variant="label"
          tone="link"
          pressableStyle={styles.sender}
          testID="admin-feedback-sender"
        >
          {senderName(item)}
        </ProfileName>
        {email ? (
          <Text variant="caption" tone="muted" selectable numberOfLines={1} style={styles.flex}>
            {email}
          </Text>
        ) : (
          <View style={styles.flex} />
        )}
        {awaitsTeamReply(messages) ? (
          <Text variant="caption" tone="spotlight" testID="admin-feedback-awaiting">
            They replied
          </Text>
        ) : null}
        <Text variant="caption" tone="muted">
          {formatRelative(item.createdAt)}
        </Text>
      </View>
      <Text selectable testID="admin-feedback-body">
        {item.body}
      </Text>
      {(item.images ?? []).length > 0 ? (
        <View style={styles.images} testID="admin-feedback-images">
          {(item.images ?? []).map((url) => (
            <Pressable
              key={url}
              accessibilityRole="link"
              accessibilityLabel="Open image"
              onPress={() => openExternalUrl(url)}
            >
              <Image source={{ uri: url }} style={styles.image} accessibilityIgnoresInvertColors />
            </Pressable>
          ))}
        </View>
      ) : null}
      {where ? (
        <Text variant="caption" tone="muted" testID="admin-feedback-where">
          {where}
        </Text>
      ) : null}
      {(item.builds ?? []).map((build) => (
        <View key={build.id} style={styles.buildRef} testID="admin-feedback-build-ref">
          <Text variant="caption" tone="muted">
            Sent to build {formatRelative(build.createdAt)}
          </Text>
          {build.taskUrl ? (
            <Pressable
              accessibilityRole="link"
              onPress={() => openExternalUrl(build.taskUrl)}
              hitSlop={8}
            >
              <Text variant="caption" tone="link">
                Open the task
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
      {messages.length > 0 ? (
        <View style={styles.thread} testID="admin-feedback-thread">
          {messages.map((message) => (
            <View
              key={message.id}
              style={[styles.message, message.fromAdmin ? styles.messageTeam : null]}
            >
              <Text variant="caption" tone={message.fromAdmin ? "spotlight" : "muted"}>
                {message.fromAdmin ? "HighScore" : senderName(item)} ·{" "}
                {formatRelative(message.createdAt)}
              </Text>
              <Text selectable>{message.body}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.replyRow}>
        <TextInput
          value={replyText}
          onChangeText={setReplyText}
          placeholder="Reply in the app (inbox + push)"
          placeholderTextColor={tokens.text.secondary}
          accessibilityLabel="Reply in the app"
          multiline
          maxLength={PLAYER_MESSAGE_MAX_LENGTH}
          editable={!replying}
          style={[styles.note, styles.flex]}
          testID="admin-feedback-reply-input"
        />
        <Button
          label="Reply"
          onPress={() =>
            void onReply(replyText.trim())
              .then(() => setReplyText(""))
              .catch(() => {
                // Toasted by the mutation; the text stays to try again.
              })
          }
          disabled={!replyReady}
          loading={replying}
          testID="admin-feedback-reply-send"
        />
      </View>
      <View style={styles.controls}>
        {FEEDBACK_STATUSES.map((s) => (
          <Chip
            key={s}
            label={FEEDBACK_STATUS_LABELS[s]}
            selected={item.status === s}
            disabled={saving}
            onPress={() => {
              // A status change can move the row out of the list, so an
              // unsaved note goes with it instead of being lost.
              if (item.status !== s) onStatus(s, dirty ? note.trim() || null : undefined);
            }}
            testID={`admin-feedback-status-${s}`}
          />
        ))}
        {email ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => openExternalUrl(replyUrl(email))}
            hitSlop={8}
            style={styles.reply}
            testID="admin-feedback-reply"
          >
            <Text variant="label" tone="link">
              Reply by email
            </Text>
          </Pressable>
        ) : null}
      </View>
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder="Private note"
        placeholderTextColor={tokens.text.secondary}
        accessibilityLabel="Private note"
        multiline
        maxLength={FEEDBACK_NOTE_MAX_LENGTH}
        style={styles.note}
        testID="admin-feedback-note"
      />
      {dirty ? (
        <View style={styles.noteActions}>
          <Button
            label="Discard"
            variant="ghost"
            onPress={() => setNote(saved)}
            disabled={saving}
          />
          <Button
            label="Save note"
            variant="secondary"
            onPress={() => onNote(note.trim() || null)}
            loading={saving}
            disabled={saving}
            testID="admin-feedback-note-save"
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Feedback is prose: hold it to a readable line instead of the full desktop width.
  panel: { gap: tokens.space.md, width: "100%", maxWidth: 880 },
  toolbar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: tokens.space.xl,
    rowGap: tokens.space.sm,
  },
  list: { gap: 0 },
  card: { gap: tokens.space.md },
  // `maxWidth` lets the chips wrap inside the wrapping toolbar on a phone.
  controls: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    flexWrap: "wrap",
    maxWidth: "100%",
  },
  empty: { paddingVertical: tokens.space.md },
  center: { paddingVertical: tokens.space.xl, alignItems: "center" },
  // Ruled, not boxed: a stack of identical rows (see `Card`).
  row: {
    gap: tokens.space.sm,
    paddingVertical: tokens.space.lg,
    paddingHorizontal: tokens.space.sm,
    borderTopWidth: 1,
    borderTopColor: tokens.border.subtle,
  },
  rowHead: { flexDirection: "row", alignItems: "center", gap: tokens.space.md },
  images: { flexDirection: "row", flexWrap: "wrap", gap: tokens.space.sm },
  image: {
    width: 96,
    height: 96,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    backgroundColor: tokens.bg.surface,
  },
  buildRef: { flexDirection: "row", alignItems: "center", gap: tokens.space.md },
  sender: { flexShrink: 1 },
  reply: { marginLeft: "auto" },
  flex: { flex: 1, minWidth: 0 },
  note: {
    ...bodyType(),
    minHeight: 44,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.sm,
    paddingHorizontal: tokens.space.md,
    paddingVertical: tokens.space.sm,
    backgroundColor: tokens.bg.elevated,
    color: tokens.text.primary,
    // ≥16px: iOS Safari zooms on smaller focused inputs (root CLAUDE.md).
    fontSize: tokens.font.size.md,
    textAlignVertical: "top",
  },
  noteActions: { flexDirection: "row", justifyContent: "flex-end", gap: tokens.space.sm },
  thread: {
    gap: tokens.space.sm,
    paddingLeft: tokens.space.md,
    borderLeftWidth: 2,
    borderLeftColor: tokens.border.default,
  },
  message: { gap: 2 },
  messageTeam: { paddingLeft: tokens.space.md },
  replyRow: { flexDirection: "row", alignItems: "flex-end", gap: tokens.space.sm },
});
