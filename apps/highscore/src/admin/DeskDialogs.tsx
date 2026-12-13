import type { InboxFilter, InboxState, Report, TaskGroup } from "@workshop/shared/feedbackDesk";
import type { ReactNode } from "react";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { IconButton, PixelIcon, Text, tokens, useToast } from "../theme";
import { Failure, Loading, quantity, Search, s, sender } from "./deskParts";
import { useAction, useSearch, useTaskGroups, useTopics } from "./feedbackQuery";

function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <Modal transparent visible onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={styles.host}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          style={StyleSheet.absoluteFill}
          onPress={close}
        />
        <View style={styles.dialog}>
          <View style={s.apart}>
            <Text variant="heading" style={s.flex}>
              {title}
            </Text>
            <IconButton accessibilityLabel="Cancel" onPress={close}>
              <PixelIcon name="close" size={16} />
            </IconButton>
          </View>
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
function Option({ title, detail, choose }: { title: string; detail: string; choose: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={choose}
      style={({ pressed }) => [styles.option, pressed && s.faded]}
    >
      <View style={[s.tight, s.flex]}>
        <Text numberOfLines={2}>{title}</Text>
        <Text variant="caption" tone="secondary">
          {detail}
        </Text>
      </View>
      <PixelIcon name="chevron-right" size={16} />
    </Pressable>
  );
}

export function TaskPicker({
  close,
  choose,
  filter,
  scope,
}: {
  close: () => void;
  choose: (task: TaskGroup) => void;
  scope?: (filter: InboxFilter, topic?: string) => void;
  filter?: (kind: "linked" | "unlinked") => void;
}) {
  const [text, setText] = useState("");
  const q = useSearch(text);
  const groups = useTaskGroups(q);
  const topics = useTopics();
  return (
    <Dialog title={filter ? "Filter feedback" : "Choose a linked task"} close={close}>
      <Search
        value={text}
        set={setText}
        placeholder={filter ? "Find a topic or task" : "Find a task by name or ID"}
      />
      <ScrollView keyboardShouldPersistTaps="handled">
        {filter && !text && (
          <>
            {scope && (
              <>
                <Option title="All feedback" detail="Open and closed" choose={() => scope("all")} />
                <Option
                  title="Player last"
                  detail="Open threads from other players who wrote last"
                  choose={() => scope("players")}
                />
                <Option
                  title="You replied"
                  detail="Open threads where the team wrote last"
                  choose={() => scope("replied")}
                />
                <Option
                  title="Your reports"
                  detail="Open threads you started"
                  choose={() => scope("mine")}
                />
              </>
            )}
            <Option
              title="Any linked task"
              detail="Review threads with work attached"
              choose={() => filter("linked")}
            />
            <Option
              title="No linked task"
              detail="Threads without a task"
              choose={() => filter("unlinked")}
            />
          </>
        )}
        {scope && (
          <>
            <Failure error={topics.error} reload={() => void topics.refetch()} />
            {topics.data
              ?.filter((t) => t.topic.includes(q.toLowerCase()))
              .map((t) => (
                <Option
                  key={t.topic}
                  title={t.topic}
                  detail={
                    "Topic / " +
                    quantity(t.count, "thread") +
                    " / " +
                    quantity(t.players, "reporter")
                  }
                  choose={() => scope("all", t.topic)}
                />
              ))}
            <Text variant="overline" tone="secondary">
              Niteshift tasks
            </Text>
          </>
        )}
        {!groups.data || q !== text.trim() ? (
          <Loading error={groups.error} reload={() => void groups.refetch()} />
        ) : (
          <>
            {groups.data.map((task) => (
              <Option
                key={task.taskId}
                title={task.label || task.taskId}
                detail={[
                  `${quantity(task.count, "thread")} · ${task.open} open`,
                  task.label ? task.taskId : null,
                ]
                  .filter(Boolean)
                  .join("  ·  ")}
                choose={() => choose(task)}
              />
            ))}
            {!groups.data.length && (
              <Text tone="secondary">{q ? "No matching tasks" : "No tasks linked yet"}</Text>
            )}
            {groups.data.length === 40 && (
              <Text tone="secondary">Showing 40 recent matches. Search to narrow the list.</Text>
            )}
          </>
        )}
      </ScrollView>
    </Dialog>
  );
}

export function useMove() {
  const action = useAction();
  const { showToast } = useToast();
  const move = (reports: Report[], state: InboxState, done?: () => void) => {
    if (action.isPending) return;
    const changes = reports
      .filter((r) => r.state !== state)
      .map(({ id, revision }) => ({ id, revision }));
    action.mutate(
      { kind: "move", reports: changes, state },
      {
        onSuccess: () => {
          showToast({
            message:
              quantity(changes.length, "thread") + (state === "closed" ? " closed" : " reopened"),
            actionLabel: "Undo",
            durationMs: 6000,
            onAction: () => {
              action.mutate(
                {
                  kind: "move",
                  reports: changes.map((r) => ({ ...r, revision: r.revision + 1 })),
                  state: state === "open" ? "closed" : "open",
                },
                {
                  onError: () =>
                    showToast({
                      message: "Thread changed. Refresh before undoing.",
                      tone: "danger",
                    }),
                },
              );
            },
          });
          done?.();
        },
      },
    );
  };
  return { action, move };
}

export function MoveDialog({
  reports,
  target,
  close,
  done,
}: {
  reports: Report[];
  target?: InboxState;
  close: () => void;
  done: () => void;
}) {
  const { action, move } = useMove();
  const single = reports.length === 1 ? reports[0] : null;
  return (
    <Dialog
      title={single ? "Change status" : `Move ${quantity(reports.length, "thread")}`}
      close={() => {
        if (!action.isPending) close();
      }}
    >
      <ScrollView>
        {reports.map((report) => (
          <Text key={report.id} numberOfLines={1} tone="secondary" variant="label">
            {sender(report)} · {report.body}
          </Text>
        ))}
        {action.isPending ? (
          <Text>Moving…</Text>
        ) : (
          <>
            {target !== "closed" && reports.some((r) => r.state !== "open") && (
              <Option
                title="Reopen"
                detail="Bring back for review. No message sent."
                choose={() => move(reports, "open", done)}
              />
            )}
            {target !== "open" && reports.some((r) => r.state !== "closed") && (
              <Option
                title="Close"
                detail={
                  reports.some((r) => r.state === "open" && r.fromAdmin === null)
                    ? "No message sent. Players can’t follow up here until the team replies."
                    : "No message sent."
                }
                choose={() => move(reports, "closed", done)}
              />
            )}
            <Failure error={action.error} />
          </>
        )}
      </ScrollView>
    </Dialog>
  );
}
const styles = StyleSheet.create({
  host: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    backgroundColor: "rgba(0,0,0,0.7)",
  },
  dialog: {
    maxHeight: "90%",
    maxWidth: 480,
    width: "100%",
    padding: 16,
    gap: 12,
    backgroundColor: tokens.bg.elevated,
    borderRadius: tokens.radius.sm,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderColor: tokens.border.subtle,
    marginTop: 8,
  },
});
