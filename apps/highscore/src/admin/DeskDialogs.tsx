import type { InboxState, Report, TaskGroup } from "@workshop/shared/feedbackDesk";
import type { ReactNode } from "react";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { IconButton, PixelIcon, Text, tokens, useToast } from "../theme";
import { Failure, Loading, quantity, Search, s, sender, stateName } from "./deskParts";
import { useAction, useSearch, useTaskGroups } from "./feedbackQuery";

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
}: {
  close: () => void;
  choose: (task: TaskGroup) => void;
  filter?: (kind: "linked" | "unlinked") => void;
}) {
  const [text, setText] = useState("");
  const q = useSearch(text);
  const groups = useTaskGroups(q);
  return (
    <Dialog title={filter ? "Filter by task" : "Choose a linked task"} close={close}>
      <Search value={text} set={setText} placeholder="Find a task by name or ID" />
      <ScrollView keyboardShouldPersistTaps="handled">
        {filter && !text && (
          <>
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
        {!groups.data || q !== text.trim() ? (
          <Loading error={groups.error} reload={() => void groups.refetch()} />
        ) : (
          <>
            {groups.data.map((task) => (
              <Option
                key={task.taskId}
                title={task.label || task.taskId}
                detail={[
                  `${quantity(task.count, "thread")} · ${task.open} in Inbox`,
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

export function MoveDialog({
  reports,
  close,
  done,
  review,
}: {
  reports: Report[];
  close: () => void;
  done: () => void;
  review?: () => void;
}) {
  const action = useAction();
  const { showToast } = useToast();
  const move = (state: InboxState) => {
    if (action.isPending) return;
    action.mutate(
      { kind: "move", state, reports: reports.map(({ id, revision }) => ({ id, revision })) },
      {
        onSuccess: () => {
          showToast({ message: `Moved to ${stateName[state]}`, tone: "success" });
          done();
        },
      },
    );
  };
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
            {reports.some((r) => r.state !== "open") && (
              <Option
                title="Move to Inbox"
                detail="Bring back for review. No message sent."
                choose={() => move("open")}
              />
            )}
            {reports.some((r) => r.state !== "player") && (
              <Option
                title="Move to Waiting"
                detail="Waiting for the player. No message sent."
                choose={() => move("player")}
              />
            )}
            {reports.some((r) => r.state !== "closed") && (
              <Option
                title={review ? "Close…" : "Close"}
                detail={
                  review
                    ? "Review related threads and an optional update."
                    : "No further action needed. No message sent."
                }
                choose={review ?? (() => move("closed"))}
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
