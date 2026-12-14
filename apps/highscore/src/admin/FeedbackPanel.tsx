import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import {
  type InboxFilter,
  type InboxState,
  inboxFilter,
  MAX_REPORTS,
  type Report,
  reportIds,
  taskId,
  topicName,
} from "@workshop/shared/feedbackDesk";
import { formatRelative } from "@workshop/ui";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
} from "react-native";
import { DraftPreview, useInboxMemory } from "../feedback/FeedbackProvider";
import { Avatar, Button, bodyType, Checkbox, IconButton, PixelIcon, Text, tokens } from "../theme";
import { FEEDBACK_SPLIT_FROM } from "./adminHistory";
import { MoveDialog, TaskPicker } from "./DeskDialogs";
import { Action, Failure, Loading, platform, Search, s, sender, stateName } from "./deskParts";
import { useInbox, useSearch } from "./feedbackQuery";
import { adjacent, excerpt, sectionCount, views } from "./inbox";
import { useAdminContentWidth } from "./parts";
import { RelatedMessagePage } from "./RelatedMessagePage";
import { TaskPage } from "./TaskPage";
import { Details, ThreadPage } from "./ThreadPage";
import { Topics } from "./Topics";
import { useAdminRoute } from "./useAdminRoute";

const noTool = { panel: undefined, ids: undefined, work: undefined };
const reset = {
  ...noTool,
  feedbackId: undefined,
  q: undefined,
  task: undefined,
  topic: undefined,
  player: undefined,
  match: undefined,
};
export function FeedbackPanel({ onReading }: { onReading: (reading: boolean) => void }) {
  const { params, go, up, finishTool } = useAdminRoute();
  const focused = useIsFocused();
  const split = useAdminContentWidth() >= FEEDBACK_SPLIT_FROM;
  const id = params.feedbackId;
  const [text, setText] = useState(params.q ?? "");
  const q = useSearch(text);
  const [picker, setPicker] = useState(false);
  const [moving, setMoving] = useState<InboxState>();
  const searching = !!text.trim();
  const task = searching
    ? undefined
    : params.task === "linked" || params.task === "unlinked"
      ? params.task
      : taskId.safeParse(params.task).data;
  const topic = searching ? undefined : topicName.safeParse(params.topic).data;
  const player = searching ? undefined : params.player;
  const filter = searching ? "all" : (inboxFilter.safeParse(params.filter).data ?? "inbox");
  const position = useInboxMemory(JSON.stringify([filter, q, task, topic, player]));
  const [selected, select] = useState<Report[] | null>(() =>
    params.panel ? null : position.batch,
  );
  // Web remounts the list. Native keeps it under the tool, so read back
  // its selection on return (Back preserves revisions, Done clears them).
  const inBatch = useRef(false);
  useEffect(() => {
    if (!focused || params.panel) return;
    if (inBatch.current) select(position.batch);
    inBatch.current = false;
    position.batch = null;
  }, [focused, position, params.panel]);
  const query = useInbox(filter, q, true, task, topic, player);
  const first = query.data?.pages[0];
  const counts = first?.counts;
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const firstId = items[0]?.id;
  const pending = text.trim() !== q || query.isPending;
  const ids = reportIds.safeParse(params.ids?.split(",") ?? [id]).data;
  const back = () => up(noTool);
  const done = () => {
    position.batch = null;
    select(null);
    finishTool(noTool);
  };
  const scope = (value: InboxFilter, topic?: string, task?: string) => {
    setPicker(false);
    position.batch = null;
    select(null);
    setText("");
    go({ ...reset, filter: value, topic, task });
  };
  const browse = ({ taskId }: { taskId: string }) => scope("all", undefined, taskId);
  const work = taskId.safeParse(params.work).data;
  const tool =
    params.panel === "related" && work ? (
      <RelatedMessagePage task={work} key={work} back={back} done={done} />
    ) : params.panel === "details" && id ? (
      <Details key={id} id={id} back={back} />
    ) : params.panel === "topics" && ids ? (
      <Topics ids={ids} key={ids.join()} back={back} done={done} browse={(t) => scope("all", t)} />
    ) : ids && ["tasks", "link", "create", "related"].includes(params.panel ?? "") ? (
      <TaskPage key={ids.join()} ids={ids} browse={browse} back={back} done={done} />
    ) : null;
  const current = !!(id || tool);
  useEffect(() => onReading(!split && current), [split, current, onReading]);
  // Search and polling never replace the current recipient.
  useEffect(() => {
    if (split && !selected && !current && firstId && !searching && !pending)
      go({ feedbackId: firstId }, true);
  }, [split, selected, current, firstId, searching, pending, go]);
  const open = (r: Report, replace = false) =>
    go(
      {
        ...noTool,
        feedbackId: r.id,
        match: r.match?.source === "Report" ? r.id : (r.match?.messageId ?? undefined),
      },
      replace || (split && Platform.OS !== "web"),
    );
  // If the current row leaves this view, Next should continue where it was.
  const following = useRef<string | undefined>(undefined);
  const currentIndex = items.findIndex((r) => r.id === id);
  const adjacentRow = adjacent(items, id);
  useEffect(() => {
    if (currentIndex >= 0) following.current = adjacentRow?.id;
  }, [currentIndex, adjacentRow?.id]);
  const next =
    currentIndex < 0 ? (items.find((r) => r.id === following.current) ?? adjacentRow) : adjacentRow;
  useEffect(() => {
    if (
      focused &&
      currentIndex === items.length - 1 &&
      currentIndex >= 0 &&
      query.hasNextPage &&
      !query.isFetching &&
      !query.isError
    ) {
      void query.fetchNextPage();
    }
  }, [
    focused,
    currentIndex,
    items.length,
    query.hasNextPage,
    query.isFetching,
    query.isError,
    query.fetchNextPage,
  ]);
  const scroll = useRef<ScrollViewInstance>(null);

  // Keyboard navigation and links can open a row beyond the visible list.
  const height = useRef(0);
  useEffect(() => {
    if (Platform.OS !== "web" || !split || selected || picker || tool || moving || pending) return;
    const keydown = (e: KeyboardEvent) => {
      if (
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.isComposing ||
        e.repeat ||
        e.defaultPrevented ||
        document.querySelector('[role="dialog"]')
      )
        return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.closest("input,textarea,select"))
      )
        return;
      if (e.key === "j" || e.key === "k") {
        const r = e.key === "j" ? next : adjacent(items, id, -1);
        if (r) {
          e.preventDefault();
          open(r);
        }
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  const filtered = !!(
    searching ||
    task ||
    topic ||
    player ||
    (filter !== "inbox" && filter !== "closed")
  );
  const label = searching
    ? "All feedback"
    : task === "linked"
      ? "Has a task"
      : task === "unlinked"
        ? "No task"
        : task
          ? first?.taskLabel || task
          : (topic ?? (player ? (items[0] ? sender(items[0]) : "Player") : views[filter]));
  const batch = (panel: string) => {
    inBatch.current = true;
    position.batch = selected;
    go({ panel, ids: selected?.map((r) => r.id).join(",") });
  };
  const cancel = () => {
    select(null);
    setMoving(undefined);
  };
  const list = (
    <View style={s.flex}>
      {selected ? (
        <View style={styles.tools}>
          <View style={s.apart}>
            <Text variant="label">{selected.length} selected</Text>
            <Action label="Cancel" quiet onPress={cancel} />
          </View>
          <View style={s.apart}>
            <Action label="Group" disabled={!selected.length} onPress={() => batch("topics")} />
            <Action label="Link task" disabled={!selected.length} onPress={() => batch("tasks")} />
            {selected.some((x) => x.state === "closed") && (
              <Action label="Reopen" onPress={() => setMoving("open")} />
            )}
            {selected.some((x) => x.state === "open") && (
              <Action label="Close" onPress={() => setMoving("closed")} />
            )}
          </View>
          {moving && (
            <MoveDialog
              target={moving}
              reports={selected.filter((x) => x.state !== moving)}
              close={() => setMoving(undefined)}
              done={cancel}
            />
          )}
        </View>
      ) : (
        <View style={styles.tools}>
          <View style={s.row}>
            {filtered ? (
              <>
                <Text style={s.flex} variant="label" numberOfLines={1}>
                  {label}
                </Text>
                {!searching && (
                  <IconButton accessibilityLabel="Clear filters" onPress={() => scope("inbox")}>
                    <PixelIcon name="close" size={16} />
                  </IconButton>
                )}
              </>
            ) : (
              <>
                {(["inbox", "closed"] as const).map((f) => (
                  <Pressable
                    key={f}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: filter === f }}
                    aria-selected={filter === f}
                    onPress={() => {
                      if (filter !== f) scope(f);
                    }}
                    style={[styles.tab, filter === f && styles.selected]}
                  >
                    <Text variant="label" tone={filter === f ? "primary" : "secondary"}>
                      {views[f]}
                      {f === "inbox" && counts ? `  ${counts.inbox}` : ""}
                    </Text>
                  </Pressable>
                ))}
                <View style={s.flex} />
              </>
            )}
            <IconButton accessibilityLabel="Filter feedback" onPress={() => setPicker(true)}>
              <PixelIcon name="sliders" />
            </IconButton>
            <Action label="Select" disabled={!items.length || pending} onPress={() => select([])} />
          </View>
          <Search
            value={text}
            placeholder="Search all feedback"
            set={(v) => {
              setText(v);
              go({ q: v || undefined, match: undefined }, true);
            }}
          />
          {filter === "players" && (
            <Text variant="caption" tone="secondary">
              Open threads where another player wrote last.
            </Text>
          )}
          {task?.startsWith("task_") && (
            <Action label="Update players" onPress={() => go({ panel: "related", work: task })} />
          )}
          {picker && (
            <TaskPicker
              close={() => setPicker(false)}
              choose={browse}
              filter={(t) => scope("all", undefined, t)}
              scope={scope}
            />
          )}
        </View>
      )}
      <ScrollView
        key={position.key}
        ref={scroll}
        onLayout={(e) => {
          height.current = e.nativeEvent.layout.height;
        }}
        style={s.flex}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (position.restore && items.length) {
            scroll.current?.scrollTo({ y: position.y, animated: false });
            position.restore = false;
          }
        }}
        scrollEventThrottle={100}
        onScroll={(e) => {
          if (!position.restore) position.y = e.nativeEvent.contentOffset.y;
        }}
      >
        {pending ? (
          <Loading error={null} reload={() => void query.refetch()} />
        ) : (
          items.map((r, i) => {
            const section = r.section;
            const checked = !!selected?.some((x) => x.id === r.id);
            const disabled = !!selected && !checked && selected.length >= MAX_REPORTS;
            const tap = () =>
              selected
                ? select(checked ? selected.filter((x) => x.id !== r.id) : [...selected, r])
                : open(r);
            const on = selected ? checked : id === r.id;
            return (
              <View
                key={r.id}
                onLayout={
                  on && split && !selected
                    ? (event) => {
                        const { y, height: row } = event.nativeEvent.layout;
                        if (!height.current) return;
                        if (y < position.y || y + row > position.y + height.current) {
                          position.y = Math.max(0, y - (height.current - row) / 2);
                          scroll.current?.scrollTo({ y: position.y, animated: false });
                        }
                      }
                    : undefined
                }
              >
                {filter === "inbox" && section && section !== items[i - 1]?.section && (
                  <View style={styles.section}>
                    <View style={s.row}>
                      <Text tone="secondary" variant="label">
                        {views[section]}
                      </Text>
                      <Text
                        variant="caption"
                        tone={section === "players" ? "spotlight" : "secondary"}
                      >
                        {counts && sectionCount(counts, section)}
                      </Text>
                    </View>
                    {!selected && <Action label="Show only" onPress={() => scope(section)} />}
                  </View>
                )}
                <View style={[styles.entry, on && styles.selected, disabled && s.faded]}>
                  {selected && (
                    <Checkbox
                      style={{ marginLeft: 12 }}
                      checked={checked}
                      disabled={disabled}
                      onChange={tap}
                      accessibilityLabel={`Select ${sender(r)} / ${r.body}`}
                    />
                  )}
                  <Pressable
                    accessibilityRole="button"
                    testID={`feedback-row-${r.id}`}
                    accessibilityState={{ selected: on, disabled }}
                    {...(Platform.OS === "web" && !selected && on
                      ? { "aria-current": "true" }
                      : {})}
                    {...(Platform.OS === "web" && selected ? { "aria-pressed": checked } : {})}
                    disabled={disabled}
                    onPress={tap}
                    style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                      s.flex,
                      styles.inside,
                      !on && hovered && styles.hover,
                      pressed && s.faded,
                    ]}
                  >
                    <View aria-hidden>
                      <Avatar
                        name={sender(r)}
                        imageUrl={userAvatarImageUrl(r.user.id, r.user.avatarVersion)}
                      />
                    </View>
                    <View style={[s.flex, { gap: 3 }]}>
                      <View style={s.row}>
                        <Text
                          numberOfLines={1}
                          style={[s.flex, styles.name, on && { color: tokens.neon.pinkTint }]}
                        >
                          {sender(r)}
                        </Text>
                        {r.imageCount > 0 && <PixelIcon size={16} name="image" />}
                        {r.taskCount > 0 && (
                          <PixelIcon size={16} name="link" color={tokens.neon.pinkTint} />
                        )}
                        {filter === "all" && (
                          <Text variant="caption" tone="secondary">
                            {stateName[r.state]}
                          </Text>
                        )}
                        <Text variant="caption" tone="secondary">
                          {formatRelative(r.activity)}
                        </Text>
                      </View>
                      <Text numberOfLines={1} style={styles.subject}>
                        {r.body.replace(/\s+/g, " ")}
                      </Text>
                      {r.match && r.match.source !== "Player" ? (
                        <Text numberOfLines={1} variant="label" tone="secondary">
                          {excerpt(r.match, q)}
                        </Text>
                      ) : (
                        <DraftPreview id={`admin:${r.id}`}>
                          <Text numberOfLines={1} variant="label" tone="secondary">
                            {r.lastBody
                              ? (r.fromAdmin ? "Team · " : "") + r.lastBody
                              : r.topics?.join(", ") ||
                                [platform(r), r.appVersion].filter(Boolean).join(" · ") ||
                                "New report"}
                          </Text>
                        </DraftPreview>
                      )}
                    </View>
                  </Pressable>
                </View>
              </View>
            );
          })
        )}
        {!pending && !items.length && !query.isError && (
          <View style={s.pad}>
            <Text variant="heading">
              {filtered
                ? "No matching threads"
                : filter === "closed"
                  ? "No closed threads"
                  : "No open threads"}
            </Text>
            {filtered && <Action label="See open threads" onPress={() => scope("inbox")} />}
          </View>
        )}
        <View style={s.pad}>
          <Failure error={query.error} reload={() => void query.refetch()} />
          {query.hasNextPage && (
            <Button
              label="Load more"
              loading={query.isFetchingNextPage}
              variant="secondary"
              onPress={() => void query.fetchNextPage()}
            />
          )}
        </View>
      </ScrollView>
    </View>
  );
  return (
    <View style={[s.flex, styles.panes]}>
      <View style={[s.flex, split && styles.sidebar, !split && id && !tool && styles.hidden]}>
        {tool ?? list}
      </View>
      {(split || (!tool && id)) && (
        <View style={s.flex}>
          {id ? (
            <ThreadPage
              key={id}
              id={id}
              split={split}
              back={() => up({ ...noTool, feedbackId: undefined, match: undefined })}
              outside={!pending && currentIndex < 0 && !query.hasNextPage && !query.isError}
              next={next && !pending && !tool && !selected ? () => open(next, !split) : undefined}
              blocked={!!tool || !!selected}
            />
          ) : (
            <View style={styles.empty}>
              <PixelIcon name="message" size={32} />
              <Text tone="secondary">
                {selected ? "Select threads to organize" : "Choose a conversation"}
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  panes: { flexDirection: "row" },
  hidden: { display: "none" },
  sidebar: {
    maxWidth: 410,
    minWidth: 310,
    flexBasis: "35%",
    backgroundColor: tokens.bg.surface,
    borderRightWidth: 1,
    borderColor: tokens.border.default,
  },
  tools: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 10, gap: 6 },
  tab: {
    paddingHorizontal: 10,
    minHeight: 40,
    justifyContent: "center",
    borderRadius: tokens.radius.sm,
  },
  selected: { backgroundColor: tokens.bg.raised },
  section: {
    ...s.apart,
    minHeight: 42,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    borderColor: tokens.border.default,
  },
  entry: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    borderColor: tokens.border.subtle,
  },
  hover: { backgroundColor: tokens.bg.elevated },
  inside: { flexDirection: "row", paddingVertical: 15, paddingHorizontal: 14, gap: 12 },
  name: { ...bodyType("semibold") },
  subject: { ...bodyType("medium"), fontSize: 15, lineHeight: 20 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
});
