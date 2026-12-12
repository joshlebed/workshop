// Keep the queue mounted when drilling in, including on a phone. Drafts
// belong to FeedbackProvider so changing sections can't discard a reply.
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import { type InboxFilter, MAX_REPORTS, type Report } from "@workshop/shared/feedbackDesk";
import { formatRelative } from "@workshop/ui";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { Avatar, Button, bodyType, Checkbox, PixelIcon, Text, tokens } from "../theme";
import { Action, Failure, Loading, platform, Search, s, sender, stateName } from "./deskParts";
import { type Navigate, type Place, useInbox, useSearch } from "./feedbackQuery";
import { useAdminContentWidth } from "./parts";
import { TaskPage } from "./TaskPage";
import { ThreadPage } from "./ThreadPage";

const filters: Record<InboxFilter, string> = {
  open: "Needs reply",
  waiting: "Waiting",
  closed: "Done",
  all: "All",
};

export function FeedbackPanel({ onReading }: { onReading: (reading: boolean) => void }) {
  const { feedbackId } = useLocalSearchParams<{ feedbackId?: string }>();
  const split = useAdminContentWidth() >= 840;
  const [filter, setFilter] = useState<InboxFilter>("open");
  const [text, setText] = useState("");
  const [stack, setStack] = useState<Place[]>(
    feedbackId ? [{ kind: "thread", id: feedbackId }] : [],
  );
  const [selected, select] = useState<string[] | null>(null);
  const q = useSearch(text);
  const query = useInbox(filter, q);
  const counts = query.data?.pages[0]?.counts;
  const items = query.data?.pages.flatMap((page) => page.items);
  const current = stack.at(-1);
  const firstId = items?.[0]?.id;
  useEffect(() => {
    onReading(!split && !!current);
  }, [split, current, onReading]);
  // Open the first result once per desktop queue. A later refresh must never
  // switch the conversation while the operator is writing.
  useEffect(() => {
    if (!split || selected || !firstId || q !== text.trim()) return;
    setStack((old) => (old.length ? old : [{ kind: "thread", id: firstId }]));
  }, [firstId, split, selected, q, text]);
  const back = () => setStack((old) => old.slice(0, -1));
  const push: Navigate = (place) => setStack((old) => [...old, place]);
  const open = (id: string) => setStack([{ kind: "thread", id }]);
  const reset = () => {
    setStack([]);
    select(null);
  };
  const empty = text
    ? "No matching conversations"
    : filter === "open"
      ? "All caught up"
      : "No conversations here";
  return (
    <View style={[s.flex, styles.panes]}>
      <View style={[s.flex, split && styles.sidebar, !split && !!current && styles.hidden]}>
        <View style={styles.tabs}>
          {(Object.keys(filters) as InboxFilter[]).map((key) => (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: filter === key }}
              style={[styles.tab, filter === key && styles.active]}
              onPress={() => {
                setFilter(key);
                reset();
              }}
            >
              <Text variant="label" style={[styles.tabLabel, filter === key && styles.activeText]}>
                {filters[key]}
              </Text>
              {key === "open" && counts && (
                <Text variant="caption" tone={filter === key ? "link" : "secondary"}>
                  {counts.inbox}
                </Text>
              )}
            </Pressable>
          ))}
        </View>
        <View style={styles.tools}>
          <Search
            value={text}
            set={(v) => {
              setText(v);
              reset();
            }}
            placeholder="Search players, messages or tasks"
          />
          <View style={s.apart}>
            {selected?.length ? (
              <Action
                label={`Link ${selected.length} to task`}
                onPress={() => push({ kind: "link", ids: selected })}
              />
            ) : (
              <Text variant="caption" tone="secondary" style={s.flex}>
                {selected
                  ? "Select reports to link"
                  : filter === "open"
                    ? "Longest waiting first"
                    : "Latest activity"}
              </Text>
            )}
            <Action
              label={selected ? "Cancel" : "Select"}
              onPress={() => {
                select(selected ? null : []);
                setStack([]);
              }}
            />
          </View>
        </View>
        <FlatList<Report>
          key={filter + q}
          data={items ?? []}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          refreshing={query.isRefetching}
          onRefresh={() => void query.refetch()}
          renderItem={({ item }) => {
            const checked = selected?.includes(item.id);
            const tap = () =>
              selected
                ? select(checked ? selected.filter((id) => id !== item.id) : [...selected, item.id])
                : open(item.id);
            const disabled = !!selected && !checked && selected.length >= MAX_REPORTS;
            return (
              <View
                style={[
                  styles.entry,
                  (checked || (stack[0]?.kind === "thread" && stack[0].id === item.id)) &&
                    styles.selected,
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
                    selected: checked || !!(stack[0]?.kind === "thread" && stack[0].id === item.id),
                    disabled,
                  }}
                  disabled={disabled}
                  onPress={tap}
                  style={({ pressed }) => [s.flex, styles.inside, pressed && s.faded]}
                >
                  <ReportRow item={item} selecting={!!selected} due={filter === "open"} />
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
          {current.kind === "thread" ? (
            <ThreadPage key={current.id} id={current.id} back={back} push={push} />
          ) : (
            <TaskPage
              key={current.ids.join(",")}
              ids={current.ids}
              back={back}
              done={() => {
                select(null);
                back();
              }}
            />
          )}
        </View>
      ) : split ? (
        <View style={[s.flex, styles.empty]}>
          <PixelIcon name="message" color={tokens.text.muted} size={32} />
          <Text tone="secondary">
            {selected ? "Select reports to link" : "Choose a conversation"}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function ReportRow({
  item: r,
  selecting,
  due,
}: {
  item: Report;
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
            {formatRelative(due ? r.waitingSince : r.activity)}
          </Text>
        </View>
        <Text numberOfLines={2}>
          {r.lastBody ? (r.fromAdmin ? "Team · " : "") + r.lastBody : r.body}
        </Text>
        <View style={s.row}>
          {r.taskLabel && <PixelIcon name="link" color={tokens.text.secondary} size={16} />}
          <Text tone="secondary" variant="caption" style={s.flex} numberOfLines={1}>
            {[
              due
                ? r.lastBody
                  ? "Player replied"
                  : "New"
                : r.fixed
                  ? "Fixed"
                  : stateName[r.state],
              r.taskLabel ?? platform(r),
            ]
              .filter(Boolean)
              .join(" · ")}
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
  tools: { paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  inside: { flexDirection: "row", gap: 12 },
  entry: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingVertical: 16,
    paddingHorizontal: 16,
    gap: 12,
    borderTopWidth: 1,
    borderColor: tokens.border.subtle,
  },
  name: { fontSize: 16, lineHeight: 22, ...bodyType("bold") },
  selected: { backgroundColor: tokens.bg.elevated },
  empty: { alignItems: "center", justifyContent: "center", gap: 12 },
});
