import { FEEDBACK_BUILD_MAX_ITEMS } from "@workshop/shared/feedback";
import { parseTaskId, type TaskSelection } from "@workshop/shared/feedbackDesk";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { Button, Text, useToast } from "../theme";
import { Action, Bar, Choices, Failure, Field, Loading, quantity, s, sender } from "./deskParts";
import { FeedbackBuildCard } from "./FeedbackBuildCard";
import { useAction, useSelection } from "./feedbackQuery";

type Props = { ids: string[]; back: () => void; done: () => void };
export function TaskPage(props: Props) {
  const query = useSelection(props.ids);
  if (!query.data)
    return <Loading back={props.back} error={query.error} reload={() => void query.refetch()} />;
  return <Tasks {...props} data={query.data} />;
}

function Tasks({ ids, back, done, data }: Props & { data: TaskSelection }) {
  const { tasks, reports, pendingBuilds } = data;
  const { showToast } = useToast();
  const [input, setInput] = useState("");
  const [label, setLabel] = useState("");
  const [adding, setAdding] = useState(false);
  const [create, setCreate] = useState(false);
  const [buildIds, setBuildIds] = useState(ids);
  const [intent, setIntent] = useState<"investigate" | "fix">("investigate");
  const [check, setCheck] = useState(false);
  const action = useAction();
  const taskId = parseTaskId(input);
  const pending = pendingBuilds[0];
  const targets = pending?.ids ?? ids;
  const only = reports.length === 1 ? reports[0] : null;
  const linked = tasks.some((task) => task.taskId === taskId && task.count === ids.length);
  return (
    <View style={s.flex}>
      <Bar back={create ? () => setCreate(false) : back}>
        <Text variant="heading">
          {create
            ? "New task"
            : pending
              ? "Check task"
              : tasks.length
                ? "Linked tasks"
                : "Link task"}
        </Text>
        <Text tone="secondary" variant="caption" numberOfLines={1}>
          {only ? sender(only) : quantity(ids.length, "reports")}
        </Text>
      </Bar>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.pad}
      >
        {tasks.map((task) => (
          <View key={task.taskId} style={s.line}>
            <Text variant="label" numberOfLines={2}>
              {task.label || task.taskId}
            </Text>
            {task.label && (
              <Text tone="secondary" variant="caption" numberOfLines={1}>
                {task.taskId}
              </Text>
            )}
            <View style={s.apart}>
              <Action
                label="Open in Niteshift ↗"
                onPress={() =>
                  openExternalUrl(`https://niteshift.dev/t/${encodeURIComponent(task.taskId)}`)
                }
              />
              {only && !create ? (
                <Action
                  quiet
                  label="Unlink"
                  disabled={action.isPending}
                  onPress={() =>
                    action.mutate({ kind: "unlink", id: only.id, taskId: task.taskId })
                  }
                />
              ) : null}
            </View>
          </View>
        ))}
        {only && tasks.length && !pending && !adding && !create ? (
          <Button variant="secondary" label="Link another task" onPress={() => setAdding(true)} />
        ) : create ? (
          <View style={s.body}>
            {buildIds.length > 0 && (
              <>
                <Choices
                  options={{ investigate: "Investigate", fix: "Fix" }}
                  value={intent}
                  onChange={setIntent}
                />
                <Text tone="secondary">
                  {intent === "investigate"
                    ? "Ask for findings without code changes."
                    : "Request a code change for review."}
                </Text>
              </>
            )}
            <FeedbackBuildCard
              selected={reports.filter((r) => buildIds.includes(r.id))}
              intent={intent}
              available={data.buildAvailable}
              onRemove={(id) =>
                buildIds.length === 1
                  ? setCreate(false)
                  : setBuildIds(buildIds.filter((x) => x !== id))
              }
              onClear={() => setCreate(false)}
              onStarted={() => setBuildIds([])}
            />
          </View>
        ) : (
          <>
            {pending && (
              <View style={s.body}>
                <Text>
                  We couldn’t confirm whether Niteshift started a task for{" "}
                  {quantity(targets.length, "report")} {formatRelative(pending.createdAt)}. Check
                  before trying again.
                </Text>
                <Action
                  label="Open Niteshift ↗"
                  onPress={() => openExternalUrl("https://niteshift.dev")}
                />
              </View>
            )}
            {!pending && !tasks.length && (
              <Text tone="secondary" numberOfLines={3}>
                {only ? only.body : reports.map(sender).join(", ")}
              </Text>
            )}
            <Field
              label="Niteshift task"
              value={input}
              set={setInput}
              placeholder="Paste a task link or ID"
              limit={1000}
            />
            {!!input.trim() && !taskId && (
              <Text tone="danger">Use a niteshift.dev task link or a task ID.</Text>
            )}
            <Field
              label="Task name (optional)"
              value={label}
              set={setLabel}
              placeholder="Short name for the inbox"
              limit={100}
            />
            <Button
              label={
                linked && !pending
                  ? "Already linked"
                  : targets.length > 1
                    ? `Link ${targets.length} reports`
                    : "Link task"
              }
              disabled={!taskId || (!pending && linked)}
              loading={action.isPending}
              onPress={() =>
                taskId &&
                action.mutate(
                  { kind: "link", ids: targets, taskId, label, buildId: pending?.id },
                  {
                    onSuccess: () => {
                      showToast({ message: "Task linked", tone: "success" });
                      done();
                    },
                  },
                )
              }
            />
            {pending ? (
              <Action
                label={check ? "Confirm no task was created" : "I checked and found no task"}
                disabled={action.isPending}
                onPress={() =>
                  check
                    ? action.mutate(
                        { kind: "confirmAbsent", buildId: pending.id },
                        { onSuccess: done },
                      )
                    : setCheck(true)
                }
              />
            ) : ids.length <= FEEDBACK_BUILD_MAX_ITEMS ? (
              <Button
                variant="secondary"
                label="Create new task"
                onPress={() => {
                  setBuildIds(ids);
                  setCreate(true);
                }}
              />
            ) : (
              <Text tone="secondary">
                Select up to {FEEDBACK_BUILD_MAX_ITEMS} reports to create a new task.
              </Text>
            )}
          </>
        )}
        <Failure error={action.error} />
      </ScrollView>
    </View>
  );
}
