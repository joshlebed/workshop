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
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import type {
  AdminFeedbackItem,
  AdminFeedbackListResponse,
  FeedbackFilter,
  FeedbackSort,
  FeedbackStatus,
} from "@workshop/shared/feedback";
import {
  FEEDBACK_BUILD_MAX_ITEMS,
  FEEDBACK_NOTE_MAX_LENGTH,
  FEEDBACK_SORTS,
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_STATUSES,
} from "@workshop/shared/feedback";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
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
import { Conversation } from "../feedback/Conversation";
import { useReplyDraft } from "../feedback/FeedbackProvider";
import { replyErrorMessage } from "../feedback/threads";
import { useAuth } from "../hooks/useAuth";
import { feedbackScreenLabel } from "../lib/feedback";
import {
  Avatar,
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
  activity: "Latest activity",
  newest: "Newest first",
  oldest: "Oldest first",
  status: "By status",
  user: "By sender",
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
  const router = useRouter();
  const { feedbackFilter } = useLocalSearchParams<{ feedbackFilter?: string }>();
  const status = FEEDBACK_STATUSES.find((s) => s === feedbackFilter) ?? null;
  const filter: FeedbackFilter = feedbackFilter === "needs_reply" ? "needs_reply" : status;
  const setFilter = (next: FeedbackFilter) =>
    router.setParams({ feedbackFilter: next ?? undefined });
  // Today's "new feedback" shortcut opens the same order as its preview.
  const [sort, setSort] = useState<FeedbackSort>(filter === "new" ? "newest" : "activity");
  const [noteDrafts] = useState(() => new Map<string, string>());
  const [buildMode, setBuildMode] = useState<"off" | "select" | "review">("off");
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
  const query = useAdminFeedbackList(filter, sort);
  const clearSelection = () => {
    setSelected(new Map());
    setBuildMode("off");
  };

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
      if (
        input.adminNote !== undefined &&
        (noteDrafts.get(saved.id)?.trim() || null) === input.adminNote
      ) {
        noteDrafts.delete(saved.id);
      }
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
  const latest = pages.at(-1);
  const counts = latest?.counts;
  const total = counts ? FEEDBACK_STATUSES.reduce((sum, s) => sum + counts[s], 0) : undefined;
  const savingId = update.isPending ? update.variables.item.id : null;

  return (
    <View style={styles.panel} testID="admin-feedback">
      <View style={styles.tabs}>
        <QueueTab
          label="All"
          count={total}
          active={filter === null}
          onPress={() => setFilter(null)}
        />
        <QueueTab
          label="Needs reply"
          count={latest?.needsReplyCount}
          active={filter === "needs_reply"}
          onPress={() => setFilter("needs_reply")}
        />
        <Choice
          tab
          title="Filter by status"
          value={status}
          options={FEEDBACK_STATUSES}
          label={(s) => FEEDBACK_STATUS_LABELS[s]}
          count={(s) => counts?.[s]}
          onSelect={setFilter}
          testID="admin-feedback-filter"
        />
      </View>
      <View style={styles.toolbar}>
        <Choice
          title="Sort by"
          value={sort}
          options={FEEDBACK_SORTS}
          label={(s) => SORT_LABELS[s]}
          onSelect={setSort}
          testID="admin-feedback-sort"
        />
        {buildMode === "off" ? (
          <Pressable
            accessibilityRole="button"
            style={styles.action}
            onPress={() => setBuildMode("select")}
          >
            <Text variant="label" tone="secondary">
              Select for build
            </Text>
          </Pressable>
        ) : (
          <View style={styles.inline}>
            <Pressable accessibilityRole="button" style={styles.action} onPress={clearSelection}>
              <Text variant="label" tone="secondary">
                Cancel
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={styles.action}
              disabled={!selected.size}
              onPress={() => setBuildMode(buildMode === "review" ? "select" : "review")}
            >
              <Text variant="label" tone={selected.size ? "link" : "muted"}>
                {buildMode === "review" ? "Edit selection" : `Review (${selected.size})`}
              </Text>
            </Pressable>
          </View>
        )}
      </View>

      <View style={buildMode === "select" ? styles.hidden : undefined}>
        <FeedbackBuildCard
          selected={[...selected.values()]}
          available={latest?.buildAvailable ?? false}
          onRemove={(id) => {
            const item = selected.get(id);
            if (item) toggleSelected(item);
            if (selected.size === 1) setBuildMode("select");
          }}
          onClear={clearSelection}
        />
      </View>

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
          {filter === "needs_reply"
            ? "No conversations need a reply."
            : status === "new"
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
              noteDrafts={noteDrafts}
              selecting={buildMode === "select"}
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
  selecting,
  selected,
  onSelect,
  onStatus,
  onNote,
  noteDrafts,
  replying,
  onReply,
}: {
  item: AdminFeedbackItem;
  saving: boolean;
  selecting: boolean;
  selected: boolean;
  onSelect: () => void;
  /** `note` is the row's unsaved note, when there is one, to save with the status. */
  onStatus: (status: FeedbackStatus, note?: string | null) => void;
  noteDrafts: Map<string, string>;
  onNote: (note: string | null) => void;
  replying: boolean;
  /** Resolves once the reply is stored; rejects when it was not. */
  onReply: (body: string) => Promise<void>;
}) {
  const saved = item.adminNote ?? "";
  // Keep edits across filter/sort changes, which unmount individual rows.
  const [note, setNote] = useState(() => noteDrafts.get(item.id) ?? saved);
  const editNote = (text: string) => {
    setNote(text);
    if (text.trim() === saved) noteDrafts.delete(item.id);
    else noteDrafts.set(item.id, text);
  };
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
  const awaiting = last ? !last.fromAdmin : item.status === "new";
  const activity = last
    ? last.fromAdmin
      ? "HighScore replied"
      : "Player replied"
    : awaiting
      ? "Needs reply"
      : "Submitted";
  const age = formatRelative(last?.createdAt ?? item.createdAt);
  const hasDraft = !!replyText.trim();
  const replyCount = messages.length === 1 ? "1 reply" : `${messages.length} replies`;
  const replyAction = hasDraft ? "Resume draft" : awaiting ? "Reply" : "Open thread";

  return (
    <View style={styles.row} testID={`admin-feedback-row-${item.id}`}>
      <View style={styles.rowHead}>
        {selecting ? (
          <Checkbox
            checked={selected}
            onChange={onSelect}
            accessibilityLabel={`Select feedback from ${name} for a build`}
            testID="admin-feedback-select"
            style={styles.check}
          />
        ) : (
          <Avatar name={name} size="sm" imageUrl={userAvatarImageUrl(item.user.id)} />
        )}
        <ProfileName
          userId={item.user.id}
          style={styles.name}
          pressableStyle={styles.sender}
          testID="admin-feedback-sender"
        >
          {name}
        </ProfileName>
        {last && (
          <View style={styles.replyCount} accessibilityLabel={replyCount}>
            <PixelIcon name="message" size={16} color={tokens.text.muted} />
            <Text variant="label" tone="muted">
              {messages.length}
            </Text>
          </View>
        )}
        {!!item.images?.length && <PixelIcon name="image" size={16} />}
        <View style={styles.spacer} />
        <Choice
          title="Change status"
          options={FEEDBACK_STATUSES}
          value={item.status}
          label={(s) => FEEDBACK_STATUS_LABELS[s]}
          disabled={saving}
          testID="admin-feedback-status"
          onSelect={(s) => {
            if (item.status !== s) onStatus(s, dirty ? note.trim() || null : undefined);
          }}
        />
        <Pressable
          onPress={() => setEditing(!editing)}
          accessibilityLabel={
            dirty
              ? "Unsaved private note"
              : saved
                ? "Details and private note"
                : "Details and notes"
          }
          accessibilityRole="button"
          accessibilityState={{ expanded: editing }}
          testID="admin-feedback-note-toggle"
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        >
          <PixelIcon
            name={saved || dirty ? "pencil" : "more-horizontal"}
            size={saved || dirty ? 16 : 24}
            color={editing || dirty ? tokens.neon.pinkTint : tokens.text.secondary}
          />
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${replyAction} · ${name} · ${item.body} · ${activity} · ${age}${last ? ` · ${replyCount} · ${last.body}` : ""}`}
        onPress={() => setOpen(true)}
        testID="admin-feedback-open"
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          styles.preview,
          (pressed || hovered) && styles.pressed,
        ]}
      >
        <View style={styles.flex}>
          <Text numberOfLines={2} style={styles.subject} testID="admin-feedback-body">
            {item.body.replace(/\s+/g, " ")}
          </Text>
          <View style={styles.caption}>
            <Text
              variant="label"
              style={[styles.previewName, (awaiting || hasDraft) && styles.link]}
              tone="secondary"
              testID={awaiting ? "admin-feedback-awaiting" : undefined}
            >
              {hasDraft ? "Resume draft" : activity}
            </Text>
            <Text variant="label" tone="muted">
              · {age}
            </Text>
          </View>
          {last && (
            <Text numberOfLines={1} style={styles.snippet} tone="secondary">
              {last.body.replace(/\s+/g, " ")}
            </Text>
          )}
        </View>
        <PixelIcon name="chevron-right" size={24} />
      </Pressable>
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
        <View style={styles.details}>
          <Text variant="label" tone="secondary">
            Submitted {formatRelative(item.createdAt)}
          </Text>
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

          <Text variant="label" style={styles.noteLabel}>
            Private note
          </Text>
          <TextInput
            value={note}
            onChangeText={editNote}
            placeholder="Only visible to admins"
            placeholderTextColor={tokens.text.secondary}
            accessibilityLabel="Private note"
            keyboardAppearance="dark"
            multiline
            maxLength={FEEDBACK_NOTE_MAX_LENGTH}
            style={styles.note}
            testID="admin-feedback-note"
          />
        </View>
      )}
      {editing && dirty ? (
        <View style={styles.noteActions}>
          <Button
            label="Discard"
            variant="ghost"
            onPress={() => {
              editNote(saved);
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
  const queryClient = useQueryClient();
  const sent = useRef(false);
  const close = () => {
    if (replying) return;
    onClose();
    // Only reorder the queue after leaving the thread. A successful reply
    // can remove this row from Needs reply, unmounting the modal with it.
    if (sent.current) void queryClient.invalidateQueries({ queryKey: adminFeedbackQueryKey });
  };
  const [sendError, setSendError] = useState<string | null>(null);
  const send = async () => {
    setSendError(null);
    try {
      await onReply(draft.trim());
      sent.current = true;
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

function QueueTab({
  label,
  count,
  active,
  onPress,
}: {
  label: string;
  count: number | undefined;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.choice, styles.tab, active && styles.activeTab]}
    >
      <Text style={styles.tabLabel} tone={active ? "link" : "secondary"}>
        {label}
      </Text>
      {count !== undefined && (
        <Text variant="label" tone={active ? "link" : "muted"}>
          {count}
        </Text>
      )}
    </Pressable>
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
  tab = false,
  count,
  disabled = false,
}: {
  title: string;
  options: readonly T[];
  value: T | null;
  label: (option: T) => string;
  onSelect: (option: T) => void;
  testID: string;
  disabled?: boolean;
  tab?: boolean;
  count?: (option: T) => number | undefined;
}) {
  const [open, setOpen] = useState(false);
  const { height } = useWindowDimensions();
  const active = tab && value !== null;
  const text = value === null ? "Status" : label(value);
  const currentCount = value && count ? count(value) : undefined;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${text}`}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.choice,
          tab && styles.tab,
          active && styles.activeTab,
          pressed && styles.pressed,
        ]}
        testID={testID}
      >
        <Text
          variant="label"
          tone={active ? "link" : "secondary"}
          style={tab ? styles.tabLabel : styles.choiceLabel}
        >
          {text}
        </Text>
        {currentCount !== undefined && (
          <Text variant="label" tone="link">
            {currentCount}
          </Text>
        )}
        <PixelIcon
          name="chevron-down"
          size={16}
          color={active ? tokens.neon.pink : tokens.text.secondary}
        />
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
                <View style={styles.inline}>
                  <Text tone={option === value ? "link" : "primary"}>{label(option)}</Text>
                  {count && <Text tone="muted">{count(option)}</Text>}
                </View>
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
  panel: { width: "100%", maxWidth: 760 },
  hidden: { display: "none" },
  tabs: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: tokens.space.lg,
    flexWrap: "wrap",
    borderBottomWidth: 1,
    borderBottomColor: tokens.border.subtle,
  },
  tab: { borderBottomWidth: tokens.bezel, borderColor: "transparent" },
  activeTab: { borderColor: tokens.neon.pink },
  tabLabel: { ...bodyType("semibold"), fontSize: 15, lineHeight: 20 },
  spacer: { flexGrow: 1 },
  more: {
    minHeight: 44,
    width: 44,
    justifyContent: "center",
    alignItems: "center",
    marginRight: -10,
  },
  subject: { ...bodyType("semibold") },
  caption: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: tokens.space.sm,
    marginTop: tokens.space.sm,
  },
  details: {
    backgroundColor: tokens.bg.surface,
    padding: tokens.space.md,
    borderRadius: tokens.radius.sm,
    marginBottom: tokens.space.sm,
  },
  noteLabel: { marginTop: tokens.space.md, marginBottom: tokens.space.sm },
  previewName: { ...bodyType("medium"), fontSize: 14, lineHeight: 20 },
  replyCount: { flexDirection: "row", alignItems: "center", gap: tokens.space.xs },
  toolbar: {
    flexWrap: "wrap",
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
    paddingBottom: tokens.space.md,
    borderTopWidth: 1,
    borderTopColor: tokens.border.subtle,
  },
  rowHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
  },
  check: { width: 44, height: 44, justifyContent: "center", marginLeft: -11, marginRight: -6 },
  sender: { minHeight: 44, justifyContent: "center" },
  name: { ...bodyType("semibold"), fontSize: 15 },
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
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.md,
    paddingVertical: tokens.space.xs,
    minHeight: 44,
  },
  pressed: { backgroundColor: tokens.bg.surface },
  snippet: { fontSize: 15, lineHeight: 21, marginTop: tokens.space.xs },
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
  action: { minHeight: 44, justifyContent: "center" },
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
