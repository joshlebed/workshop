// Keep the selected thread independent of the filtered list. Drafts
// belong to FeedbackProvider so changing sections can't discard a reply.
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import {
  type InboxFilter,
  MAX_REPORTS,
  type Report,
  reportIds,
  taskId,
} from "@workshop/shared/feedbackDesk";
import { formatRelative } from "@workshop/ui";
import { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { Avatar, Button, bodyType, Checkbox, PixelIcon, Text, tokens } from "../theme";
import { MoveDialog, TaskPicker } from "./DeskDialogs";
import { Action, Failure, Loading, platform, Search, s, sender, stateName } from "./deskParts";
import { useInbox, useSearch } from "./feedbackQuery";
import { useAdminContentWidth } from "./parts";
import { TaskPage } from "./TaskPage";
import { ThreadPage } from "./ThreadPage";
import { useAdminRoute } from "./useAdminRoute";

const filters: Record<InboxFilter, string> = {
  open: "Open",
  "player-last": "Player last",
  closed: "Closed",
};

export function FeedbackPanel({ onReading }: { onReading: (reading: boolean) => void }) {
  const { params, go, up } = useAdminRoute();
  const split = useAdminContentWidth() >= 840;
  const filter: InboxFilter =
    params.filter === "closed" || params.filter === "player-last" ? params.filter : "open";
  const [text, setText] = useState(params.q ?? "");
  const [selected, select] = useState<Report[] | null>(null);
  const [picker, setPicker] = useState(false);
  const [moving, setMoving] = useState(false);
  const task =
    params.task === "linked" || params.task === "unlinked"
      ? params.task
      : taskId.safeParse(params.task).data;
  const q = useSearch(text);
  const query = useInbox(filter, q, true, task);
  const firstPage = query.data?.pages[0];
  const counts = firstPage?.counts;
  const items = query.data?.pages.flatMap((page) => page.items);
  const id = params.feedbackId;
  const linking = params.panel === "tasks" || params.panel === "create" || params.panel === "link";
  const ids = linking ? reportIds.safeParse(params.ids?.split(",") ?? [id]).data : undefined;
  const current = !!(id || ids);
  const firstId = items?.[0]?.id;
  useEffect(() => {
    onReading(!split && current);
  }, [split, current, onReading]);
  // Replace automatic choices. Never switch away when a reply removes a row from Player last.
  useEffect(() => {
    if (!split || selected || current || !firstId || text.trim() !== q) return;
    go({ feedbackId: firstId }, true);
  }, [split, selected, current, firstId, q, text, go]);
  const reset = { feedbackId: undefined, panel: undefined, ids: undefined };
  const back = () =>
    up({ panel: undefined, ids: undefined, feedbackId: params.panel ? id : undefined });
  const group = (value: { taskId: string } | null) => {
    setPicker(false);
    select(null);
    go({ ...reset, task: value?.taskId });
  };
  const empty = text
    ? "No matching conversations"
    : filter === "open"
      ? "All caught up"
      : "No conversations here";
  return (
    <View style={[s.flex, styles.panes]}>
      <View style={[s.flex, split && styles.sidebar, !split && current && styles.hidden]}>
        <View style={styles.tabs}>
          {(Object.keys(filters) as InboxFilter[]).map((key) => (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: filter === key }}
              style={[styles.tab, filter === key && styles.active]}
              onPress={() => {
                if (key !== filter) {
                  select(null);
                  go({ ...reset, filter: key });
                }
              }}
            >
              <Text variant="label" style={[styles.tabLabel, filter === key && styles.activeText]}>
                {filters[key]}
              </Text>
              {key !== "closed" && !task && !text && counts && (
                <Text variant="caption" tone={filter === key ? "link" : "secondary"}>
                  {key === "open" ? counts.inbox : counts.playerLast}
                </Text>
              )}
            </Pressable>
          ))}
        </View>
        <View style={styles.tools}>
          {task && (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Clear task filter"
              style={[s.row, s.inset]}
              onPress={() => group(null)}
            >
              <PixelIcon name="link" size={16} />
              <Text style={s.flex} numberOfLines={1} variant="label">
                {task === "linked"
                  ? "Any linked task"
                  : task === "unlinked"
                    ? "No linked task"
                    : firstPage?.taskLabel || task}
              </Text>
              <PixelIcon name="close" size={16} />
            </Pressable>
          )}
          <Search
            value={text}
            set={(v) => {
              setText(v);
              go({ ...reset, q: v || undefined }, true);
            }}
            placeholder="Search players, messages, tasks…"
          />
          <View style={s.apart}>
            {selected ? (
              <>
                <Text variant="label">{selected.length} selected</Text>
                <Action label="Move" disabled={!selected.length} onPress={() => setMoving(true)} />
                <Action
                  label="Link task"
                  disabled={!selected.length}
                  onPress={() =>
                    go({
                      panel: "tasks",
                      ids: selected.map((r) => r.id).join(","),
                      feedbackId: undefined,
                    })
                  }
                />
                <Action
                  quiet
                  label="Cancel"
                  onPress={() => {
                    select(null);
                    go(reset, true);
                  }}
                />
              </>
            ) : (
              <>
                <Pressable
                  accessibilityRole="button"
                  style={[s.row, { minHeight: 44 }]}
                  onPress={() => setPicker(true)}
                >
                  <PixelIcon name="link" size={16} />
                  <Text variant="label" tone="secondary">
                    By task
                  </Text>
                  <PixelIcon name="chevron-down" size={16} />
                </Pressable>
                <Text variant="caption" tone="secondary" numberOfLines={1}>
                  Latest activity
                </Text>
                <Action
                  label="Select"
                  onPress={() => {
                    select([]);
                    go(reset, true);
                  }}
                />
              </>
            )}
          </View>
          {picker && (
            <TaskPicker
              choose={group}
              close={() => setPicker(false)}
              filter={(kind) => group({ taskId: kind })}
            />
          )}
          {moving && selected && (
            <MoveDialog
              reports={selected}
              close={() => setMoving(false)}
              done={() => {
                setMoving(false);
                select(null);
                go(reset, true);
              }}
            />
          )}
        </View>
        <FlatList<Report>
          key={JSON.stringify([filter, q, task])}
          data={items ?? []}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          refreshing={query.isRefetching}
          onRefresh={() => void query.refetch()}
          renderItem={({ item }) => {
            const checked = selected?.some((r) => r.id === item.id);
            const tap = () => {
              if (!selected) return go({ feedbackId: item.id, panel: undefined, ids: undefined });
              go(reset, true);
              select(checked ? selected.filter((r) => r.id !== item.id) : [...selected, item]);
            };
            const disabled = !!selected && !checked && selected.length >= MAX_REPORTS;
            return (
              <View
                style={[
                  styles.entry,
                  (checked || id === item.id) && styles.selected,
                  disabled && s.faded,
                ]}
              >
                {selected && (
                  <Checkbox
                    accessibilityLabel={`Select ${sender(item)}`}
                    checked={!!checked}
                    disabled={disabled}
                    onChange={tap}
                  />
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{
                    selected: checked || !!(id === item.id),
                    disabled,
                  }}
                  disabled={disabled}
                  onPress={tap}
                  style={({ pressed }) => [s.flex, styles.inside, pressed && s.faded]}
                >
                  <ReportRow
                    item={item}
                    grouped={!!task && task !== "linked"}
                    selecting={!!selected}
                    due={filter !== "closed"}
                  />
                </Pressable>
              </View>
            );
          }}
          ListEmptyComponent={
            query.isPending ? (
              <Loading error={null} reload={() => void query.refetch()} />
            ) : !query.isError ? (
              <View style={s.pad}>
                <Text variant="heading">{empty}</Text>
              </View>
            ) : undefined
          }
          ListFooterComponent={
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
          }
        />
      </View>
      {current ? (
        <View style={s.flex}>
          {ids ? (
            <TaskPage
              key={ids.join(",")}
              ids={ids}
              browse={group}
              back={back}
              done={() => {
                select(null);
                go({ panel: undefined, ids: undefined }, true);
              }}
            />
          ) : id ? (
            <ThreadPage split={split} key={id} id={id} back={back} />
          ) : null}
        </View>
      ) : split ? (
        <View style={[s.flex, styles.empty]}>
          <PixelIcon name="message" color={tokens.text.muted} size={32} />
          <Text tone="secondary">
            {selected ? "Select threads to move or link" : "Choose a conversation"}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function ReportRow({
  item: r,
  grouped,
  selecting,
  due,
}: {
  item: Report;
  grouped: boolean;
  selecting: boolean;
  due: boolean;
}) {
  const name = sender(r);
  return (
    <>
      {!selecting && <Avatar name={name} imageUrl={userAvatarImageUrl(r.user.id)} size="sm" />}
      <View style={[s.flex, s.tight]}>
        <View style={s.row}>
          <Text variant="label" numberOfLines={1} style={[s.flex, styles.name]}>
            {name}
          </Text>
          <Text variant="caption" tone="secondary">
            {formatRelative(r.activity)}
          </Text>
        </View>
        <Text numberOfLines={2}>
          {r.lastBody ? (r.fromAdmin ? "Team · " : "") + r.lastBody : r.body}
        </Text>
        <View style={s.row}>
          <Text tone={r.state === "open" ? "primary" : "secondary"} variant="caption">
            {due
              ? r.fromAdmin
                ? "Team replied"
                : r.lastBody
                  ? "Player replied"
                  : r.taskCount
                    ? "No reply yet"
                    : "New"
              : stateName[r.state]}
          </Text>
          {r.taskLabel && !grouped && (
            <PixelIcon name="link" color={tokens.text.secondary} size={16} />
          )}
          <Text tone="secondary" variant="caption" style={s.flex} numberOfLines={1}>
            {grouped || !r.taskLabel
              ? [platform(r), r.appVersion, r.taskCount > 1 ? `${r.taskCount} tasks` : null]
                  .filter(Boolean)
                  .join(" · ")
              : r.taskCount > 1
                ? `${r.taskCount} tasks · ${r.taskLabel}`
                : r.taskLabel}
          </Text>
          {r.imageCount > 0 && <PixelIcon name="image" color={tokens.text.secondary} size={16} />}
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  panes: { flexDirection: "row" },
  hidden: { display: "none" },
  sidebar: {
    maxWidth: 410,
    flexBasis: "42%",
    borderRightWidth: 1,
    borderColor: tokens.border.subtle,
  },
  tabs: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderColor: tokens.border.subtle,
  },
  tab: {
    flexDirection: "row",
    gap: 6,
    justifyContent: "center",
    alignItems: "center",
    minHeight: 48,
    borderBottomWidth: 2,
    borderColor: "transparent",
  },
  tabLabel: { fontSize: 14, lineHeight: 20, color: tokens.text.secondary },
  active: { borderColor: tokens.neon.pink },
  activeText: { color: tokens.text.primary },
  tools: { paddingHorizontal: 16, paddingTop: 12, gap: 4 },
  inside: { flexDirection: "row", gap: 12 },
  entry: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 12,
    borderTopWidth: 1,
    borderColor: tokens.border.subtle,
  },
  name: { fontSize: 16, lineHeight: 22, ...bodyType("bold") },
  selected: { backgroundColor: tokens.bg.elevated },
  empty: { alignItems: "center", justifyContent: "center", gap: 12 },
});
