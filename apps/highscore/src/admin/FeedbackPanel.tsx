// Keep the queue mounted when drilling in, including on a phone. Drafts
// belong to FeedbackProvider so changing sections can't discard a reply.
import { userAvatarImageUrl } from "@workshop/api-client/avatar";
import type { DeskView, InboxFilter, Issue, Report } from "@workshop/shared/feedbackDesk";
import { formatRelative } from "@workshop/ui";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { Avatar, Button, bodyType, Checkbox, PixelIcon, Text, tokens } from "../theme";
import {
  Action,
  Choices,
  Failure,
  issueName,
  Loading,
  quantity,
  Search,
  s,
  sender,
  stateName,
} from "./deskParts";
import { type Navigate, type Place, useInbox, useIssues, useSearch } from "./feedbackQuery";
import { IssuePage, LinkIssue } from "./IssuePage";
import { useAdminContentWidth } from "./parts";
import { ThreadPage } from "./ThreadPage";

const sections: Record<DeskView, string> = {
  inbox: "Inbox",
  issues: "Issues",
  followups: "Follow-ups",
};
const filters: Record<InboxFilter, string> = {
  open: "Needs us",
  waiting: "Waiting",
  closed: "Closed",
  all: "All",
};

export function FeedbackPanel({ onReading }: { onReading: (reading: boolean) => void }) {
  const { feedbackId } = useLocalSearchParams<{ feedbackId?: string }>();
  const split = useAdminContentWidth() >= 840;
  const [view, setView] = useState<DeskView>("inbox");
  const [filter, setFilter] = useState<InboxFilter>("open");
  const [text, setText] = useState("");
  const [stack, setStack] = useState<Place[]>(
    feedbackId ? [{ kind: "thread", id: feedbackId }] : [],
  );
  const [selected, select] = useState<string[] | null>(null);
  const q = useSearch(text);
  const inbox = view === "inbox";
  const queue = useInbox(filter, q, inbox);
  const issues = useIssues(view === "followups" ? "followups" : "issues", q, !inbox);
  const counts = useInbox().data?.pages[0]?.counts;
  const query = inbox ? queue : issues;
  const items = inbox
    ? queue.data?.pages.flatMap((page) => page.items)
    : issues.data?.pages.flatMap((page) => page.items);
  const current = stack.at(-1);
  const firstId = items?.[0]?.id;
  useEffect(() => {
    onReading(!split && !!current);
  }, [split, current, onReading]);
  // Open the first result once per desktop queue. A later refresh must never
  // switch the conversation while the operator is writing.
  useEffect(() => {
    if (!split || selected || !firstId || q !== text.trim()) return;
    setStack((old) =>
      old.length
        ? old
        : [
            view === "inbox"
              ? { kind: "thread", id: firstId }
              : { kind: "issue", id: firstId, review: view === "followups" },
          ],
    );
  }, [firstId, split, selected, view, q, text]);
  const back = () => setStack((old) => old.slice(0, -1));
  const push: Navigate = (place) => setStack((old) => [...old, place]);
  const open = (id: string) =>
    setStack([
      inbox ? { kind: "thread", id } : { kind: "issue", id, review: view === "followups" },
    ]);
  const reset = () => {
    setStack([]);
    select(null);
  };
  const empty = text
    ? "No matching results"
    : view === "followups"
      ? "No follow-ups due"
      : view === "issues"
        ? "No issues yet"
        : filter === "open"
          ? "All caught up"
          : "No conversations here";
  return (
    <View style={[s.flex, styles.panes]}>
      <View style={[s.flex, split && styles.sidebar, !split && !!current && styles.hidden]}>
        <View style={styles.tabs}>
          {(["inbox", "issues", "followups"] as const).map((key) => (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: view === key }}
              style={[styles.tab, view === key && styles.active]}
              onPress={() => {
                setView(key);
                setText("");
                reset();
              }}
            >
              <Text variant="label" style={[styles.tabLabel, view === key && styles.activeText]}>
                {sections[key]}
              </Text>
              {counts && (
                <Text variant="caption" tone={view === key ? "link" : "secondary"}>
                  {counts[key]}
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
            placeholder={inbox ? "Search players and messages" : "Search issues, tasks and PRs"}
          />
          {inbox && (
            <Choices<InboxFilter>
              options={filters}
              value={filter}
              onChange={(f) => {
                setFilter(f);
                reset();
              }}
            />
          )}
          <View style={s.apart}>
            {selected ? (
              <Action
                label={`Link ${selected.length || ""} to issue`}
                disabled={!selected.length}
                onPress={() => push({ kind: "link", ids: selected })}
              />
            ) : (
              <Text variant="caption" tone="secondary" style={s.flex}>
                {inbox
                  ? filter === "open"
                    ? "Urgent first, then longest waiting"
                    : "Latest activity"
                  : view === "issues"
                    ? "Priority and task reviews first"
                    : "Private updates ready to review"}
              </Text>
            )}
            {view !== "followups" && (
              <Action
                label={inbox ? (selected ? "Cancel" : "Select") : "+ New issue"}
                onPress={() => {
                  if (inbox) {
                    select(selected ? null : []);
                    setStack([]);
                  } else setStack([{ kind: "link", ids: [] }]);
                }}
              />
            )}
          </View>
        </View>
        <FlatList<Issue | Report>
          key={view + filter + q}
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
            const disabled = !!selected && !checked && selected.length >= 50;
            return (
              <View
                style={[
                  styles.entry,
                  (checked || (current && "id" in current && current.id === item.id)) &&
                    styles.selected,
                  disabled && s.faded,
                ]}
              >
                {selected && "user" in item && (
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
                    selected: checked || !!(current && "id" in current && current.id === item.id),
                    disabled,
                  }}
                  disabled={disabled}
                  onPress={tap}
                  style={({ pressed }) => [s.flex, styles.inside, pressed && s.faded]}
                >
                  {"user" in item ? (
                    <ReportRow item={item} selecting={!!selected} due={filter === "open"} />
                  ) : (
                    <IssueRow item={item} review={view === "followups"} />
                  )}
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
                {view === "followups" && !text && (
                  <Text tone="secondary">
                    Verify a release on an issue to review updates for players on that platform.
                  </Text>
                )}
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
            <ThreadPage
              key={current.id}
              id={current.id}
              recipient={current.recipient}
              back={back}
              push={push}
            />
          ) : current.kind === "issue" ? (
            <IssuePage
              key={current.id}
              id={current.id}
              review={!!current.review}
              back={back}
              push={push}
            />
          ) : (
            <LinkIssue
              ids={current.ids}
              back={back}
              done={(id) => {
                select(null);
                setStack((old) => [...old.slice(0, -1), { kind: "issue", id }]);
              }}
            />
          )}
        </View>
      ) : split ? (
        <View style={[s.flex, styles.empty]}>
          <PixelIcon name={inbox ? "message" : "link"} color={tokens.text.muted} size={32} />
          <Text tone="secondary">
            {selected
              ? "Select reports to link"
              : inbox
                ? "Choose a conversation"
                : "Choose an issue"}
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
          {r.urgent && (
            <Text variant="caption" tone="spotlight">
              Urgent
            </Text>
          )}
          <Text variant="caption" tone="secondary">
            {formatRelative(due ? (r.reviewAt ?? r.waitingSince) : r.activity)}
          </Text>
        </View>
        <Text numberOfLines={2}>
          {r.lastBody ? (r.fromAdmin ? "Team · " : "") + r.lastBody : r.body}
        </Text>
        <View style={s.row}>
          {r.issueTitle && <PixelIcon name="link" color={tokens.text.secondary} size={16} />}
          <Text tone="secondary" variant="caption" style={s.flex} numberOfLines={1}>
            {[
              !due
                ? stateName[r.state]
                : r.reviewAt
                  ? "Check in"
                  : r.lastBody
                    ? "Player replied"
                    : "New",
              r.owner,
              !due && r.reviewAt
                ? `Review ${new Date(r.reviewAt).toLocaleDateString()}`
                : undefined,
              r.issueTitle ?? (r.platform === "ios" ? "iOS" : r.platform === "web" ? "Web" : null),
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

function IssueRow({ item: i, review }: { item: Issue; review: boolean }) {
  return (
    <View style={[s.flex, s.tight]}>
      <View style={s.row}>
        <Text
          variant="label"
          tone={i.attention || i.urgent ? "spotlight" : "secondary"}
          style={s.flex}
        >
          {review
            ? quantity(i.followups, "follow-up")
            : i.attention
              ? `Review ${quantity(i.attention, "task")}`
              : i.urgent
                ? "Urgent"
                : issueName[i.state]}
        </Text>
        <Text variant="caption" tone="secondary">
          {formatRelative(i.updatedAt)}
        </Text>
      </View>
      <Text style={styles.name} numberOfLines={2}>
        {i.title}
      </Text>
      <Text variant="caption" tone="secondary" numberOfLines={1}>
        {[
          quantity(i.players, "player"),
          quantity(i.reports, "report"),
          quantity(i.taskCount, "task"),
          i.owner,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panes: { flexDirection: "row" },
  hidden: { display: "none" },
  sidebar: {
    maxWidth: 420,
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
  tabLabel: { fontSize: 16, lineHeight: 22, color: tokens.text.secondary },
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
