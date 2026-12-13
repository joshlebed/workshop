import { FEEDBACK_BUILD_MAX_ITEMS } from "@workshop/shared/feedback";
import { parseTaskId, type TaskSelection } from "@workshop/shared/feedbackDesk";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { Button, Text, useToast } from "../theme";
import { TaskPicker } from "./DeskDialogs";
import { Action, Bar, Choices, Failure, Field, Loading, quantity, s, sender } from "./deskParts";
import { FeedbackBuildCard } from "./FeedbackBuildCard";
import { useAction, useSelection, useTaskGroups } from "./feedbackQuery";
import { useAdminRoute } from "./useAdminRoute";

type Props = {
  browse: (task: TaskSelection["tasks"][number]) => void;
  ids: string[];
  back: () => void;
  done: () => void;
};
export function TaskPage(props: Props) {
  const query = useSelection(props.ids);
  if (!query.data)
    return <Loading back={props.back} error={query.error} reload={() => void query.refetch()} />;
  return <Tasks {...props} data={query.data} />;
}

function Tasks({ browse, ids, back, done, data }: Props & { data: TaskSelection }) {
  const { tasks, reports, pendingBuilds } = data;
  const { showToast } = useToast();
  const [rename, setRename] = useState("");
  const [name, setName] = useState("");
  const [input, setInput] = useState("");
  const [label, setLabel] = useState("");
  const [picker, setPicker] = useState(false);
  const { go, params, up } = useAdminRoute();
  const adding = params.panel === "link";
  const create =
    params.panel === "create" && !pendingBuilds.length && ids.length <= FEEDBACK_BUILD_MAX_ITEMS;
  const backToTasks = () => up({ panel: "tasks" });
  const [buildIds, setBuildIds] = useState(ids);
  const [intent, setIntent] = useState<"investigate" | "fix">("investigate");
  const [check, setCheck] = useState(false);
  const action = useAction();
  const taskId = parseTaskId(input);
  const matching = useTaskGroups(taskId ?? "", !!taskId);
  const savedName = matching.data?.find((t) => t.taskId === taskId)?.label;
  const pending = pendingBuilds[0];
  const targets = pending?.ids ?? ids;
  const only = reports.length === 1 ? reports[0] : null;
  const linked = tasks.some((task) => task.taskId === taskId && task.count === ids.length);
  return (
    <View style={s.flex}>
      <Bar back={create || adding ? backToTasks : back}>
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
          {only ? sender(only) : quantity(ids.length, "report")}
        </Text>
      </Bar>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.pad}
      >
        {!only && !create && (
          <View style={s.tight}>
            {reports.map((r) => (
              <Text key={r.id} numberOfLines={1} variant="label">
                {sender(r)} / {r.body}
              </Text>
            ))}
          </View>
        )}
        {tasks.map((task) => (
          <View key={task.taskId} style={s.line}>
            {!only && (
              <Text variant="caption" tone="secondary">
                Linked to {task.count} of {ids.length} selected threads
              </Text>
            )}
            <Text variant="label" numberOfLines={2}>
              {task.label || task.taskId}
            </Text>
            {task.label && (
              <Text tone="secondary" variant="caption" numberOfLines={1}>
                {task.taskId}
              </Text>
            )}
            {rename === task.taskId && (
              <>
                <Field label="Name for all linked threads" value={name} set={setName} limit={60} />
                <View style={s.apart}>
                  <Action label="Cancel" quiet onPress={() => setRename("")} />
                  <Action
                    label="Save name"
                    disabled={!name.trim() || action.isPending}
                    onPress={() =>
                      action.mutate(
                        { kind: "renameTask", taskId: task.taskId, label: name.trim() },
                        { onSuccess: () => setRename("") },
                      )
                    }
                  />
                </View>
              </>
            )}
            <View style={s.wrap}>
              <Action
                label="Niteshift ↗"
                onPress={() =>
                  openExternalUrl(`https://niteshift.dev/t/${encodeURIComponent(task.taskId)}`)
                }
              />
              {!create && only && !adding && (
                <>
                  <Action label="View threads" onPress={() => browse(task)} />
                  <Action
                    label="Update players"
                    onPress={() => go({ panel: "related", work: task.taskId })}
                  />
                  <Action
                    label="Rename"
                    quiet
                    onPress={() => {
                      setRename(task.taskId);
                      setName(task.label?.slice(0, 60) ?? "");
                    }}
                  />
                </>
              )}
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
          <Button
            variant="secondary"
            label="Link another task"
            onPress={() => go({ panel: "link" })}
          />
        ) : create ? (
          <View style={s.body}>
            {buildIds.length > 0 && (
              <Text variant="label" tone="secondary">
                Only the original reports and attachments below go to Niteshift. Replies and private
                notes stay here.
              </Text>
            )}
            {buildIds.length > 0 && (
              <>
                <Choices
                  options={{ investigate: "Investigate", fix: "Request change" }}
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
                  ? backToTasks()
                  : setBuildIds(buildIds.filter((x) => x !== id))
              }
              onClear={backToTasks}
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
            {!pending && only && !tasks.length && (
              <Text tone="secondary" numberOfLines={3}>
                {only.body}
              </Text>
            )}
            {!pending && <Action label="Browse linked tasks" onPress={() => setPicker(true)} />}
            {picker && (
              <TaskPicker
                close={() => setPicker(false)}
                choose={(task) => {
                  setInput(task.taskId);
                  setLabel(task.label ?? "");
                  setPicker(false);
                }}
              />
            )}
            <Field
              label="Niteshift task"
              value={input}
              set={(value) => {
                if (taskId && parseTaskId(value) !== taskId) setLabel("");
                setInput(value);
              }}
              placeholder="Paste a task link or ID"
              limit={1000}
            />
            {!!input.trim() && !taskId && (
              <Text tone="danger">Use a niteshift.dev task link or a task ID.</Text>
            )}
            {savedName ? (
              <Text variant="label">{savedName}</Text>
            ) : (
              (taskId || label) && (
                <Field
                  label="Task name (optional)"
                  value={label}
                  set={setLabel}
                  placeholder="Short name for the inbox"
                  limit={100}
                />
              )
            )}
            {(input.trim() || pending) && (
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
                    {
                      kind: "link",
                      ids: targets,
                      taskId,
                      label: savedName ?? label,
                      buildId: pending?.id,
                    },
                    {
                      onSuccess: () => {
                        showToast({ message: "Task linked", tone: "success" });
                        done();
                      },
                    },
                  )
                }
              />
            )}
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
                  go({ panel: "create" });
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
