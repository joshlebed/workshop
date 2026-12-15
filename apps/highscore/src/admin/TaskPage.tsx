import { FEEDBACK_BUILD_MAX_ITEMS } from "@workshop/shared/feedback";
import { parseTaskId, type TaskSelection } from "@workshop/shared/feedbackDesk";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { useState } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { ProfileName } from "../components/ProfileName";
import { Button, Text, tokens, useToast } from "../theme";
import { TaskPicker } from "./DeskDialogs";
import { Action, Bar, Failure, Field, Loading, quantity, s, sender } from "./deskParts";
import { BuildStarted, FeedbackBuildCard, useFeedbackBuild } from "./FeedbackBuildCard";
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
  // Old bookmarks for the separate create page now open the combined form.
  const adding = params.panel === "link" || params.panel === "create";
  const backToTasks = () => up({ panel: "tasks" });
  const [buildIds, setBuildIds] = useState(ids);
  const build = useFeedbackBuild();
  const [check, setCheck] = useState(false);
  const action = useAction();
  const taskId = parseTaskId(input);
  const matching = useTaskGroups(taskId ?? "", !!taskId);
  const savedName = matching.data?.find((t) => t.taskId === taskId)?.label;
  const pending = pendingBuilds[0];
  const targets = pending?.ids ?? ids;
  const only = reports.length === 1 ? reports[0] : null;
  const linked = tasks.some((task) => task.taskId === taskId && task.count === ids.length);
  const managing = !!only && tasks.length > 0 && !pending && !adding;
  const pasting = !!input.trim();
  const tooMany = ids.length > FEEDBACK_BUILD_MAX_ITEMS;
  const showBuild = !pending && !tooMany && !pasting;

  if (build.started) {
    return (
      <ScrollView contentContainerStyle={s.pad}>
        <BuildStarted started={build.started} done={done} />
      </ScrollView>
    );
  }

  return (
    <View style={s.flex}>
      <Bar back={adding ? backToTasks : back}>
        <Text variant="heading">
          {pending ? "Check task" : managing ? "Linked tasks" : "Link task"}
        </Text>
        {only ? (
          <ProfileName userId={only.user.id} tone="secondary" variant="caption">
            {sender(only)}
          </ProfileName>
        ) : (
          <Text tone="secondary" variant="caption">
            {quantity(showBuild ? buildIds.length : targets.length, "report")}
          </Text>
        )}
      </Bar>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.pad}
      >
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
              {only && !adding && (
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
              {only ? (
                <Action
                  quiet
                  label="Unlink"
                  disabled={action.isPending || build.sending}
                  onPress={() =>
                    action.mutate({ kind: "unlink", id: only.id, taskId: task.taskId })
                  }
                />
              ) : null}
            </View>
          </View>
        ))}
        {managing ? (
          <Button
            variant="secondary"
            label="Link another task"
            onPress={() => go({ panel: "link" })}
          />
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
            <View style={s.tight}>
              <View style={s.apart}>
                <Text variant="heading">Existing task</Text>
                {!pending && (
                  <Action
                    label="Browse linked tasks"
                    disabled={build.sending}
                    onPress={() => setPicker(true)}
                  />
                )}
              </View>
              <TextInput
                accessibilityLabel="Existing task"
                value={input}
                editable={!build.sending}
                onChangeText={(value) => {
                  if (taskId && parseTaskId(value) !== taskId) setLabel("");
                  setInput(value);
                }}
                placeholder="Paste a task link or ID"
                placeholderTextColor={tokens.text.muted}
                autoCorrect={false}
                autoCapitalize="none"
                style={s.input}
                maxLength={1000}
              />
            </View>
            {pasting && !taskId && (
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
            {!showBuild && (!only || pasting) && (
              <View style={s.tight}>
                {reports.map((r) => (
                  <View key={r.id}>
                    {!only && (
                      <ProfileName userId={r.user.id} variant="label">
                        {sender(r)}
                      </ProfileName>
                    )}
                    <Text numberOfLines={2} variant="label" tone="secondary">
                      {r.body}
                    </Text>
                  </View>
                ))}
              </View>
            )}
            {(pasting || pending) && (
              <Button
                label={
                  linked && !pending
                    ? "Already linked"
                    : targets.length > 1
                      ? `Link ${targets.length} reports`
                      : "Link task"
                }
                disabled={!taskId || build.sending || (!pending && linked)}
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
                disabled={action.isPending || build.sending}
                onPress={() =>
                  check
                    ? action.mutate(
                        { kind: "confirmAbsent", buildId: pending.id },
                        { onSuccess: done },
                      )
                    : setCheck(true)
                }
              />
            ) : tooMany && !pasting ? (
              <Text tone="secondary">
                Select up to {FEEDBACK_BUILD_MAX_ITEMS} reports to create a new task.
              </Text>
            ) : null}
            {showBuild && (
              <FeedbackBuildCard
                selected={reports.filter((r) => buildIds.includes(r.id))}
                build={build}
                available={data.buildAvailable}
                disabled={action.isPending}
                onRemove={(id) => setBuildIds(buildIds.filter((x) => x !== id))}
              />
            )}
          </>
        )}
        <Failure error={action.error} />
      </ScrollView>
    </View>
  );
}
