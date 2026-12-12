// The admin dashboard's Feedback tab (`/admin?tab=feedback`): everything
// people send from the in-app Feedback sheet, for triage. Filter by status,
// sort, set a status (the row then leaves a filtered list, with Undo), keep a
// private note, answer in the app (open the thread from the row: the reply lands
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
} from "@workshop/shared/feedback";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { adminFeedbackQueryKey, replyToFeedback, updateAdminFeedback } from "../api/feedback";
import { ProfileName } from "../components/ProfileName";
import { Attachments, Conversation } from "../feedback/Conversation";
import { useReplyDraft } from "../feedback/FeedbackProvider";
import { replyErrorMessage } from "../feedback/threads";
import { useAuth } from "../hooks/useAuth";
import { feedbackScreenLabel } from "../lib/feedback";
import {
  Button,
  bodyType,
  Card,
  Checkbox,
  IconButton,
  PixelIcon,
  Sheet,
  Text,
  tokens,
  useToast,
} from "../theme";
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
        <Choice
          filter
          title="Filter by status"
          value={status ?? "all"}
          options={[...FEEDBACK_STATUSES, "all"] as const}
          label={(s) => {
            const count = s === "all" ? total : counts?.[s];
            const label = s === "all" ? "All" : FEEDBACK_STATUS_LABELS[s];
            return count == null ? label : `${label} · ${count}`;
          }}
          onSelect={(s) => setStatus(s === "all" ? null : s)}
          testID="admin-feedback-filter"
        />
        <Choice
          title="Sort by"
          value={sort}
          options={FEEDBACK_SORTS}
          label={(s) => SORT_LABELS[s]}
          onSelect={setSort}
          testID="admin-feedback-sort"
        />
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
        <View testID="admin-feedback-list">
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
  /** Resolves once the reply is stored; rejects when it was not. */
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
  const messages = item.messages ?? [];
  const [replyText, setReplyText] = useReplyDraft(`admin:${item.id}`);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const last = messages.at(-1);
  const name = senderName(item);
  const awaiting = awaitsTeamReply(messages);
  const replyCount = messages.length === 1 ? "1 reply" : `${messages.length} replies`;
  const replyAction = replyText.trim() ? "Resume draft" : last ? replyCount : "Reply";

  return (
    <View style={styles.row} testID={`admin-feedback-row-${item.id}`}>
      <View style={styles.rowHead}>
        <Checkbox
          checked={selected}
          onChange={onSelect}
          accessibilityLabel="Select for a build"
          testID="admin-feedback-select"
          style={styles.check}
        />
        <ProfileName
          userId={item.user.id}
          tone="link"
          style={styles.name}
          pressableStyle={styles.sender}
          testID="admin-feedback-sender"
        >
          {name}
        </ProfileName>
        <Text variant="label" tone="muted">
          {formatRelative(item.createdAt)}
        </Text>
        <View style={styles.flex} />
        <Choice
          title="Change status"
          options={FEEDBACK_STATUSES}
          value={item.status}
          label={(s) => FEEDBACK_STATUS_LABELS[s]}
          disabled={saving}
          testID="admin-feedback-status"
          onSelect={(s) => {
            // Changing the status can remove this row from the filtered list.
            if (item.status !== s) onStatus(s, dirty ? note.trim() || null : undefined);
          }}
        />
      </View>
      <Text selectable testID="admin-feedback-body">
        {item.body}
      </Text>
      <Attachments images={item.images} />
      {where ? (
        <Text variant="label" tone="muted" style={styles.where} testID="admin-feedback-where">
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
      {last && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setOpen(true)}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
            styles.preview,
            (pressed || hovered) && styles.pressed,
          ]}
        >
          <View style={styles.inline}>
            <Text
              variant="label"
              tone={awaiting ? "spotlight" : "secondary"}
              testID={awaiting ? "admin-feedback-awaiting" : undefined}
            >
              {awaiting ? "They replied" : "HighScore replied"}
            </Text>
            <Text variant="label" tone="muted">
              {formatRelative(last.createdAt)}
            </Text>
          </View>
          <Text numberOfLines={2} style={styles.snippet}>
            {last.body.replace(/\s+/g, " ")}
          </Text>
        </Pressable>
      )}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={() => setOpen(true)}
          testID="admin-feedback-open"
          style={({ pressed }) => [styles.inline, styles.action, pressed && styles.pressed]}
        >
          <PixelIcon name="message" size={16} color={tokens.neon.pinkTint} />
          <Text style={styles.link}>{replyAction}</Text>
          {last && <PixelIcon name="chevron-right" size={16} color={tokens.neon.pinkTint} />}
        </Pressable>
        <Pressable
          onPress={() => setEditing(!editing)}
          accessibilityRole="button"
          accessibilityState={{ expanded: editing }}
          testID="admin-feedback-note-toggle"
          style={({ pressed }) => [styles.inline, styles.action, pressed && styles.pressed]}
        >
          <PixelIcon name="pencil" size={16} />
          <Text variant="label" tone="secondary">
            {dirty ? "Unsaved note" : saved && !editing ? "View private note" : "Private note"}
          </Text>
          <PixelIcon name={editing ? "chevron-up" : "chevron-down"} size={16} />
        </Pressable>
      </View>
      {open && (
        <AdminThread
          item={item}
          replying={replying}
          draft={replyText}
          onDraft={setReplyText}
          onClose={() => setOpen(false)}
          onReply={onReply}
        />
      )}
      {editing && (
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="Only visible to admins"
          placeholderTextColor={tokens.text.secondary}
          accessibilityLabel="Private note"
          keyboardAppearance="dark"
          multiline
          maxLength={FEEDBACK_NOTE_MAX_LENGTH}
          style={styles.note}
          testID="admin-feedback-note"
        />
      )}
      {editing && dirty ? (
        <View style={styles.noteActions}>
          <Button
            label="Discard"
            variant="ghost"
            onPress={() => {
              setNote(saved);
              setEditing(false);
            }}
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

/** Keep the queue mounted behind the conversation so returning preserves position. */
function AdminThread({
  item,
  replying,
  draft,
  onDraft,
  onClose,
  onReply,
}: {
  item: AdminFeedbackItem;
  replying: boolean;
  draft: string;
  onDraft: (text: string) => void;
  onClose: () => void;
  onReply: (body: string) => Promise<void>;
}) {
  const email = item.user.email;
  const name = senderName(item);
  const close = () => {
    if (!replying) onClose();
  };
  const [sendError, setSendError] = useState<string | null>(null);
  const send = async () => {
    setSendError(null);
    try {
      await onReply(draft.trim());
      onDraft("");
    } catch (error) {
      setSendError(replyErrorMessage(error));
    }
  };
  return (
    <Modal visible transparent animationType="none" onRequestClose={close}>
      <SafeAreaView edges={["top"]} style={styles.backdrop}>
        <View style={styles.detail}>
          <Conversation
            admin
            original={item}
            messages={item.messages ?? []}
            player={item.user}
            canReply
            draft={draft}
            onDraft={onDraft}
            sending={replying}
            sendError={sendError}
            onSend={send}
            header={
              <View style={styles.detailHeader}>
                <IconButton
                  accessibilityLabel="Back to feedback"
                  onPress={close}
                  disabled={replying}
                  style={styles.icon}
                >
                  <PixelIcon name="chevron-left" color={tokens.text.primary} />
                </IconButton>
                <View style={styles.flex}>
                  <Text variant="heading" numberOfLines={1} accessibilityRole="header">
                    {name}
                  </Text>
                  {email && email !== name && (
                    <Text selectable numberOfLines={1} variant="label" tone="secondary">
                      {email}
                    </Text>
                  )}
                </View>
                {email && (
                  <IconButton
                    accessibilityLabel="Reply by email"
                    onPress={() => openExternalUrl(replyUrl(email))}
                    testID="admin-feedback-reply"
                    style={styles.icon}
                  >
                    <PixelIcon name="mail" color={tokens.neon.pink} />
                  </IconButton>
                )}
              </View>
            }
          />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

/** One visible value per control. Only mount the active picker. */
function Choice<T extends string>({
  title,
  options,
  value,
  label,
  onSelect,
  testID,
  filter = false,
  disabled = false,
}: {
  title: string;
  options: readonly T[];
  value: T;
  label: (option: T) => string;
  onSelect: (option: T) => void;
  testID: string;
  disabled?: boolean;
  filter?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { height } = useWindowDimensions();
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${label(value)}`}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
        testID={testID}
      >
        {filter && <PixelIcon name="sliders" size={16} />}
        <Text variant="label" tone="secondary" style={styles.choiceLabel}>
          {label(value)}
        </Text>
        <PixelIcon name="chevron-down" size={16} />
      </Pressable>
      {open && (
        <Sheet visible onRequestClose={() => setOpen(false)} contentStyle={styles.sheet}>
          <View style={styles.inline}>
            <Text accessibilityRole="header" variant="heading" style={styles.flex}>
              {title}
            </Text>
            <IconButton accessibilityLabel="Close" onPress={() => setOpen(false)}>
              <PixelIcon name="close" />
            </IconButton>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: height * 0.6 }}>
            {options.map((option) => (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityState={{ selected: option === value }}
                onPress={() => {
                  setOpen(false);
                  onSelect(option);
                }}
                testID={`${testID}-${option}`}
                style={({ pressed }) => [styles.option, pressed && styles.pressed]}
              >
                <Text tone={option === value ? "link" : "primary"}>{label(option)}</Text>
                {option === value && <PixelIcon name="check" color={tokens.neon.pink} />}
              </Pressable>
            ))}
          </ScrollView>
        </Sheet>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  panel: { width: "100%", maxWidth: 760, gap: tokens.space.sm },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  choice: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs, minHeight: 44 },
  choiceLabel: { ...bodyType("semibold"), fontSize: 14 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 48,
  },
  sheet: { width: "100%", maxWidth: 560, alignSelf: "center" },
  card: { gap: tokens.space.md },
  empty: { paddingVertical: tokens.space.md },
  center: { paddingVertical: tokens.space.xl, alignItems: "center" },
  row: {
    paddingTop: tokens.space.xs,
    paddingBottom: tokens.space.sm,
    borderTopWidth: 1,
    borderTopColor: tokens.border.subtle,
  },
  rowHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    marginBottom: tokens.space.xs,
  },
  check: { width: 44, height: 44, justifyContent: "center", marginLeft: -11, marginRight: -6 },
  sender: { minHeight: 44, justifyContent: "center" },
  name: { ...bodyType("semibold") },
  where: { marginTop: tokens.space.xs },
  buildRef: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    marginTop: tokens.space.sm,
  },
  inline: { flexDirection: "row", alignItems: "center", gap: tokens.space.sm },
  link: { ...bodyType("semibold"), color: tokens.neon.pinkTint, fontSize: 14, lineHeight: 20 },
  preview: {
    minHeight: 44,
    justifyContent: "center",
    gap: tokens.space.xs,
    marginTop: tokens.space.lg,
    marginBottom: tokens.space.xs,
  },
  pressed: { backgroundColor: tokens.bg.surface },
  snippet: { fontSize: 15, lineHeight: 21 },
  flex: { flex: 1, minWidth: 0 },
  backdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: Platform.OS === "web" ? "rgba(0,0,0,0.7)" : tokens.bg.canvas,
  },
  detail: {
    width: "100%",
    maxWidth: 560,
    flex: 1,
    ...(Platform.OS === "web" ? { maxHeight: 820 } : {}),
    backgroundColor: tokens.bg.canvas,
  },
  detailHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    paddingHorizontal: tokens.space.sm,
    paddingVertical: tokens.space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.border.default,
  },
  icon: { width: 44, height: 44 },
  actions: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap" },
  action: { minHeight: 44 },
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
  noteActions: {
    marginTop: tokens.space.sm,
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: tokens.space.sm,
  },
});
