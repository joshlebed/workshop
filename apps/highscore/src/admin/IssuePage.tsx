import { FEEDBACK_BUILD_MAX_ITEMS } from "@workshop/shared/feedback";
import type {
  Followup,
  Intent,
  Issue,
  IssueDetails,
  IssueState,
  IssueTask,
  Target,
  TaskStage,
} from "@workshop/shared/feedbackDesk";
import { formatRelative, openExternalUrl } from "@workshop/ui";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Button, Checkbox, Text } from "../theme";
import {
  Action,
  Bar,
  Choices,
  Failure,
  Field,
  intentName,
  issueName,
  Loading,
  quantity,
  Search,
  s,
  sender,
  stageName,
  targetName,
} from "./deskParts";
import { FeedbackBuildCard } from "./FeedbackBuildCard";
import { type Navigate, useAction, useIssue, useIssues, useSearch } from "./feedbackQuery";

type Back = () => void;
type Change = (id: string) => void;

export function LinkIssue({ ids, back, done }: { ids: string[]; back: Back; done: Change }) {
  const [creating, create] = useState(!ids.length);
  const [text, set] = useState("");
  const issues = useIssues("issues", useSearch(text), !creating);
  const [follow, setFollow] = useState(false);
  const [match, choose] = useState<Issue>();
  const action = useAction();
  if (creating)
    return <IssueForm ids={ids} done={done} back={ids.length ? () => create(false) : back} />;
  return (
    <View style={s.flex}>
      <Bar back={back} action={<Action label="+ New issue" onPress={() => create(true)} />}>
        <Text variant="heading">Link {quantity(ids.length, "report")}</Text>
      </Bar>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <Search
          value={text}
          set={(v) => {
            set(v);
            choose(undefined);
          }}
          placeholder="Find an issue or task"
        />
        {match ? (
          <View style={s.body}>
            <View style={s.inset}>
              <Text variant="heading">{match.title}</Text>
              <Text tone="secondary">{match.summary || "No private summary"}</Text>
              <Text variant="label">
                {issueName[match.state]} · {quantity(match.players, "player")} ·{" "}
                {quantity(match.taskCount, "task")}
              </Text>
            </View>
            <Checkbox label="Follow up after release" checked={follow} onChange={setFollow} />
            <Text variant="caption" tone="secondary">
              Each conversation stays private. Players receive a message only when you send one.
            </Text>
            <Failure error={action.error} />
            <Button
              label="Link to this issue"
              loading={action.isPending}
              onPress={() =>
                action.mutate(
                  { kind: "link", id: match.id, ids, follow },
                  { onSuccess: () => done(match.id) },
                )
              }
            />
            <Action label="Choose another issue" onPress={() => choose(undefined)} />
          </View>
        ) : (
          <View>
            {issues.isPending && <Loading error={null} reload={() => void issues.refetch()} />}
            <Failure error={issues.error} reload={() => void issues.refetch()} />
            {issues.data?.pages[0]?.items.length === 0 && (
              <Text tone="secondary">No matching issues. Create one for these reports.</Text>
            )}
            {issues.data?.pages
              .flatMap((page) => page.items)
              .map((i) => (
                <Pressable
                  key={i.id}
                  accessibilityRole="button"
                  style={s.line}
                  onPress={() => choose(i)}
                >
                  <Text>{i.title}</Text>
                  <Text variant="label" tone="secondary">
                    {issueName[i.state]} · {quantity(i.players, "player")} ·{" "}
                    {quantity(i.taskCount, "task")}
                  </Text>
                </Pressable>
              ))}
            {issues.hasNextPage && (
              <Action label="More issues" onPress={() => void issues.fetchNextPage()} />
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function IssueForm({
  ids,
  issue,
  back,
  done,
}: {
  ids: string[];
  issue?: Issue;
  back: Back;
  done: Change;
}) {
  const [revision] = useState(issue?.revision ?? 0);
  const [title, setTitle] = useState(issue?.title ?? "");
  const [summary, setSummary] = useState(issue?.summary ?? "");
  const [urgent, setUrgent] = useState(issue?.urgent ?? false);
  const [follow, setFollow] = useState(false);
  const [state, setState] = useState<IssueState>(issue?.state ?? "investigating");
  const [claim, setClaim] = useState<boolean>();
  const action = useAction();
  const values = { title, summary, urgent };
  return (
    <View style={s.flex}>
      <Bar back={back}>
        <Text variant="heading">{issue ? "Edit issue" : "New issue"}</Text>
      </Bar>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.pad}
      >
        <Field
          label="Issue title"
          value={title}
          set={setTitle}
          limit={120}
          placeholder="What’s going wrong?"
        />
        <Field
          label="Private summary"
          value={summary}
          set={setSummary}
          limit={2000}
          multi
          placeholder="Symptoms, findings and next steps"
        />
        <Checkbox
          checked={urgent}
          onChange={setUrgent}
          label="Urgent · prioritize linked reports"
        />
        {issue ? (
          <>
            <Text variant="label">Decision</Text>
            <Choices<IssueState> options={issueName} value={state} onChange={setState} />
            <View style={s.apart}>
              <Text>
                Owner ·{" "}
                {claim === undefined ? (issue.owner ?? "Unassigned") : claim ? "Me" : "Unassigned"}
              </Text>
              <Action
                label={(claim ?? !!issue.owner) ? "Unassign" : "Assign to me"}
                onPress={() => setClaim(!(claim ?? !!issue.owner))}
              />
            </View>
          </>
        ) : ids.length ? (
          <Checkbox checked={follow} onChange={setFollow} label="Follow up after release" />
        ) : (
          <Text tone="secondary">Internal issues stay out of the player inbox.</Text>
        )}
        <Failure error={action.error} />
        <Button
          label={
            issue
              ? "Save changes"
              : ids.length
                ? `Create and link ${quantity(ids.length, "report")}`
                : "Create issue"
          }
          disabled={!title.trim()}
          loading={action.isPending}
          onPress={() =>
            action.mutate(
              issue
                ? { kind: "edit", id: issue.id, revision, state, claim, ...values }
                : { kind: "create", ids, follow, ...values },
              { onSuccess: ({ id }) => done(id) },
            )
          }
        />
      </ScrollView>
    </View>
  );
}

type Section = "reports" | "tasks" | "release";
type Mode =
  | { kind: "edit" }
  | { kind: "build" }
  | { kind: "task"; task?: IssueTask; pending?: IssueDetails["pendingBuilds"][number] };
export function IssuePage({
  id,
  back,
  push,
  review,
}: {
  id: string;
  back: Back;
  push: Navigate;
  review: boolean;
}) {
  const query = useIssue(id);
  const [section, set] = useState<Section>(review ? "release" : "reports");
  const [mode, open] = useState<Mode>();
  const action = useAction();
  const data = query.data;
  const [absent, confirmAbsent] = useState<string>();
  const cancel = () => open(undefined);
  if (!data) return <Loading error={query.error} reload={() => void query.refetch()} back={back} />;
  const { issue: i, tasks, reports, recipients, releases, pendingBuilds } = data;
  if (mode?.kind === "edit") return <IssueForm issue={i} ids={[]} back={cancel} done={cancel} />;
  if (mode?.kind === "task")
    return <TaskForm issue={i} task={mode.task} pending={mode.pending} back={cancel} />;
  if (mode?.kind === "build") return <Build data={data} back={cancel} />;
  return (
    <View style={s.flex}>
      <Bar back={back} action={<Action label="Edit" onPress={() => open({ kind: "edit" })} />}>
        <Text variant="label" tone={i.urgent ? "spotlight" : "secondary"}>
          {i.urgent ? "Urgent · " : ""}
          {issueName[i.state]} · {i.owner ?? "Unassigned"}
        </Text>
      </Bar>
      <ScrollView
        contentContainerStyle={s.pad}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <View style={s.tight}>
          <Text variant="title">{i.title}</Text>
          <Text variant="label" tone="secondary">
            {quantity(i.players, "player")} · {quantity(i.reports, "report")} · Updated{" "}
            {formatRelative(i.updatedAt)}
          </Text>
        </View>
        {!!i.summary && <Text selectable>{i.summary}</Text>}
        <Choices<Section>
          options={{ reports: "Reports", tasks: `Tasks ${tasks.length}`, release: "Releases" }}
          value={section}
          onChange={set}
        />
        {section === "reports" && (i.attention > 0 || recipients.length > 0) && (
          <View style={s.apart}>
            {(i.attention > 0 || pendingBuilds.length > 0) && (
              <Action
                label={
                  pendingBuilds.length
                    ? "Check uncertain task start"
                    : `Review ${quantity(i.attention, "task")}`
                }
                onPress={() => set("tasks")}
              />
            )}
            {recipients.length > 0 && (
              <Action
                label={`Review ${quantity(recipients.length, "follow-up")}`}
                onPress={() => set("release")}
              />
            )}
          </View>
        )}
        <Failure error={action.error ?? query.error} reload={() => void query.refetch()} />
        {section === "reports" ? (
          <View style={s.body}>
            {!reports.length && (
              <Text tone="secondary">
                Link player reports from the inbox. You can also track a task directly.
              </Text>
            )}
            {reports.map((r) => (
              <View key={r.id} style={s.block}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => push({ kind: "thread", id: r.id })}
                  style={s.tight}
                >
                  <View style={s.apart}>
                    <Text variant="label" tone="link" numberOfLines={1} style={s.flex}>
                      {sender(r)}
                    </Text>
                    <Text variant="caption" tone="secondary">
                      {r.platform === "ios"
                        ? "iOS"
                        : r.platform === "web"
                          ? "Web"
                          : "Unknown platform"}{" "}
                      · {formatRelative(r.createdAt)}
                    </Text>
                  </View>
                  <Text numberOfLines={3}>{r.body}</Text>
                </Pressable>
                <View style={s.apart}>
                  <Checkbox
                    checked={r.follow}
                    disabled={action.isPending}
                    onChange={(follow) =>
                      action.mutate({
                        kind: "link",
                        id: i.id,
                        ids: [r.id],
                        follow,
                        replaceFollow: true,
                      })
                    }
                    label="Follow up after release"
                  />
                  <Action
                    label="Unlink"
                    quiet
                    disabled={action.isPending}
                    onPress={() => action.mutate({ kind: "unlink", id, feedbackId: r.id })}
                  />
                </View>
              </View>
            ))}
          </View>
        ) : section === "tasks" ? (
          <>
            <View style={s.apart}>
              <Text variant="heading">Niteshift</Text>
              <Action label="+ Link task" onPress={() => open({ kind: "task" })} />
            </View>
            <Text variant="label" tone="secondary">
              Check progress in Niteshift and update the stage and PRs here.
            </Text>
            {pendingBuilds.map((p) => (
              <View style={s.inset} key={p.id}>
                <Text tone="spotlight">Unconfirmed start · {formatRelative(p.createdAt)}</Text>
                <Text selectable>{p.id}</Text>
                <Text>Check Niteshift for this build ID before starting more work.</Text>
                <Action
                  label="Confirm existing task"
                  onPress={() => open({ kind: "task", pending: p })}
                />
                {absent === p.id ? (
                  <>
                    <Text tone="spotlight">
                      Only clear this after checking the build ID in Niteshift. Clearing permits a
                      new request.
                    </Text>
                    <Button
                      label="I confirmed no task started"
                      variant="secondary"
                      loading={action.isPending}
                      onPress={() =>
                        action.mutate({
                          kind: "confirmAbsent",
                          id,
                          revision: i.revision,
                          buildId: p.id,
                        })
                      }
                    />
                    <Action label="Cancel" onPress={() => confirmAbsent(undefined)} />
                  </>
                ) : (
                  <Action label="No task found" quiet onPress={() => confirmAbsent(p.id)} />
                )}
              </View>
            ))}
            {tasks.map((task) => (
              <View key={task.taskId} style={s.block}>
                <View style={s.apart}>
                  <Text variant="label">
                    {intentName[task.intent]} · {stageName[task.stage]}
                  </Text>
                  <Action label="Update" onPress={() => open({ kind: "task", task })} />
                </View>
                <Text variant="caption" tone="secondary" selectable>
                  {task.taskId} · Checked {formatRelative(task.updatedAt)}
                </Text>
                <View style={s.wrap}>
                  {/^[a-zA-Z0-9_-]{6,80}$/.test(task.taskId) ? (
                    <Action
                      label="Open in Niteshift ↗"
                      onPress={() => openExternalUrl(`https://niteshift.dev/t/${task.taskId}`)}
                    />
                  ) : (
                    <Text selectable>{task.taskId}</Text>
                  )}
                  {task.prs.map((pr) => (
                    <Action
                      key={pr}
                      label={`PR #${pr} ↗`}
                      onPress={() =>
                        openExternalUrl(`https://github.com/joshlebed/workshop/pull/${pr}`)
                      }
                    />
                  ))}
                </View>
              </View>
            ))}
            {!!reports.length && (
              <Button
                label="Prepare new task"
                disabled={!!pendingBuilds.length}
                onPress={() => open({ kind: "build" })}
              />
            )}
          </>
        ) : (
          <ReleasePanel
            issue={i}
            recipients={recipients}
            releases={releases}
            reports={reports}
            push={push}
            refresh={() => void query.refetch()}
          />
        )}
      </ScrollView>
    </View>
  );
}

function TaskForm({
  issue,
  task,
  pending,
  back,
}: {
  issue: Issue;
  task?: IssueTask;
  pending?: IssueDetails["pendingBuilds"][number];
  back: Back;
}) {
  const action = useAction();
  const [value, set] = useState(task?.taskId ?? "");
  const [intent, setIntent] = useState<Intent>(task?.intent ?? pending?.intent ?? "fix");
  const [stage, setStage] = useState<TaskStage>(task?.stage ?? "working");
  const [text, setText] = useState(task?.prs.join(", ") ?? "");
  const prs = text.trim()
    ? text
        .trim()
        .split(/[,\s]+/)
        .map((t) => Number(t.replace(/^#/, "")))
    : [];
  const valid =
    prs.length <= 50 && prs.every((n) => Number.isInteger(n) && n > 0 && n <= 2147483647);
  const taskId =
    task?.taskId ??
    value
      .trim()
      .match(/^(?:https:\/\/niteshift\.dev\/(?:[^?#]+\/)?)?(task_[\w-]{4,74})\/?(?:[?#].*)?$/)?.[1];
  const { id } = issue;
  const [revision] = useState(issue.revision);
  return (
    <View style={s.flex}>
      <Bar back={back}>
        <Text variant="heading">{task ? "Update task" : "Link Niteshift task"}</Text>
      </Bar>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.pad}
      >
        {task ? (
          <Text selectable>{value}</Text>
        ) : (
          <Field
            label="Niteshift link or task ID"
            value={value}
            set={set}
            limit={500}
            placeholder="https://niteshift.dev/t/task_…"
          />
        )}
        {value && !taskId ? (
          <Text tone="danger">Enter a Niteshift task URL or an ID starting with task_.</Text>
        ) : null}
        <Text variant="label">Purpose</Text>
        <Choices<Intent> options={intentName} value={intent} onChange={setIntent} />
        <Text variant="label">Stage</Text>
        <Choices<TaskStage> options={stageName} value={stage} onChange={setStage} />
        <Field
          label="Pull request numbers · optional"
          value={text}
          set={setText}
          placeholder="123, 124"
          limit={600}
        />
        {!valid && <Text tone="danger">Enter up to 50 PR numbers separated by commas.</Text>}
        <Failure error={action.error} />
        <Button
          label={task ? "Save task" : "Link task"}
          disabled={!taskId || !valid}
          loading={action.isPending}
          onPress={() =>
            taskId &&
            action.mutate(
              { kind: "task", id, revision, buildId: pending?.id, taskId, stage, intent, prs },
              { onSuccess: back },
            )
          }
        />
        {task && (
          <Action
            label="Unlink task"
            disabled={action.isPending}
            onPress={() =>
              action.mutate(
                { kind: "unlinkTask", id, revision, taskId: task.taskId },
                { onSuccess: back },
              )
            }
          />
        )}
      </ScrollView>
    </View>
  );
}

function Build({ data, back }: { data: IssueDetails; back: Back }) {
  const [intent, set] = useState<Intent>("investigate");
  const [ids, select] = useState<string[]>([]);
  const remove = (id: string) => select(ids.filter((i) => i !== id));
  return (
    <View style={s.flex}>
      <Bar back={back}>
        <Text variant="heading">Prepare task</Text>
      </Bar>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={s.pad}
        keyboardShouldPersistTaps="handled"
      >
        <Text>{data.issue.title}</Text>
        {data.tasks
          .filter((t) => t.stage !== "completed" && t.stage !== "failed")
          .map((t) => (
            <Text key={t.taskId} tone="spotlight">
              Existing {intentName[t.intent].toLowerCase()} task · {stageName[t.stage]}
            </Text>
          ))}
        <Choices<Intent> options={intentName} value={intent} onChange={set} />
        <Text tone="secondary">
          {intent === "investigate"
            ? "Ask for findings without code changes."
            : "Request a code change for review."}{" "}
          Choose up to {FEEDBACK_BUILD_MAX_ITEMS} reports.
        </Text>
        {data.reports.map((r) => (
          <Checkbox
            key={r.id}
            label={r.body.slice(0, 120)}
            checked={ids.includes(r.id)}
            disabled={!ids.includes(r.id) && ids.length >= FEEDBACK_BUILD_MAX_ITEMS}
            onChange={(v) => (v ? select([...ids, r.id]) : remove(r.id))}
          />
        ))}
        <FeedbackBuildCard
          issueId={data.issue.id}
          intent={intent}
          selected={data.reports.filter((r) => ids.includes(r.id))}
          available={data.buildAvailable}
          onRemove={remove}
          onClear={() => select([])}
        />
      </ScrollView>
    </View>
  );
}

function ReleasePanel({
  issue,
  releases,
  recipients,
  reports,
  push,
  refresh,
}: Pick<IssueDetails, "issue" | "releases" | "recipients" | "reports"> & {
  push: Navigate;
  refresh: Back;
}) {
  const action = useAction();
  const [platform, set] = useState<Target>("web");
  const [proof, setProof] = useState("");
  const [verifying, verify] = useState(false);
  const [rolling, rollback] = useState<string>();
  const [skipping, skip] = useState<Followup>();
  const [reason, explain] = useState("");
  const { id, revision } = issue;
  const held = new Set(
    reports
      .filter((r) => r.follow && !releases.some((v) => v.active && r.platform === v.platform))
      .map((r) => r.user.id),
  );
  return (
    <>
      <Failure error={action.error} reload={refresh} />
      <View style={s.apart}>
        <Text variant="heading">Releases</Text>
        {releases.filter((r) => r.active).length < 2 && (
          <Action
            label={verifying ? "Cancel" : "+ Verify release"}
            onPress={() => verify(!verifying)}
          />
        )}
      </View>
      {verifying && (
        <View style={s.body}>
          <Text tone="secondary">
            Confirm the fix is live for everyone on this platform. For iOS, check the build and
            runtime. A merged PR alone is insufficient.
          </Text>
          <Choices<Target> options={targetName} value={platform} onChange={set} />
          {releases.some((r) => r.platform === platform && r.active) ? (
            <Text>Already verified.</Text>
          ) : (
            <>
              <Field
                label="Release evidence"
                placeholder="Deployment link, version and checks"
                limit={500}
                multi
                value={proof}
                set={setProof}
              />
              <Button
                label={`Verify ${targetName[platform]} release`}
                disabled={!proof.trim()}
                loading={action.isPending}
                onPress={() =>
                  action.mutate(
                    { kind: "verify", id, revision, platform, proof },
                    {
                      onSuccess: () => {
                        verify(false);
                        setProof("");
                      },
                    },
                  )
                }
              />
            </>
          )}
        </View>
      )}
      {!releases.length && (
        <Text tone="secondary">
          Verify the release for each platform to prepare private follow-ups. Nothing sends
          automatically.
        </Text>
      )}
      {releases.map((r) => (
        <View key={r.id} style={s.inset}>
          <View style={s.apart}>
            <Text variant="label" tone={r.active ? "success" : "secondary"}>
              {targetName[r.platform]} · {r.active ? "Verified" : "Rolled back"}
            </Text>
            <Text variant="caption" tone="secondary">
              {formatRelative(r.verifiedAt)}
            </Text>
          </View>
          <Text selectable>{r.proof}</Text>
          <Text variant="caption" tone="secondary">
            {r.sent} sent · {r.skipped} skipped
          </Text>
          {r.active &&
            (rolling === r.id ? (
              <View style={s.body}>
                <Text>Pause follow-ups and return this issue to Investigating?</Text>
                <Button
                  label="Confirm rollback"
                  variant="secondary"
                  loading={action.isPending}
                  onPress={() =>
                    action.mutate(
                      { kind: "rollback", id, revision, releaseId: r.id },
                      { onSuccess: () => rollback(undefined) },
                    )
                  }
                />
                <Action label="Cancel" onPress={() => rollback(undefined)} />
              </View>
            ) : (
              <Action label="Record rollback" quiet onPress={() => rollback(r.id)} />
            ))}
        </View>
      ))}
      <View style={s.block}>
        <Text variant="heading">Follow-ups · {recipients.length}</Text>
        {!!held.size && (
          <Text tone="secondary">
            {quantity(held.size, "player")} waiting for platform verification
          </Text>
        )}
        {!recipients.length && !held.size && (
          <Text tone="secondary">No updates to review. Mark interested players under Reports.</Text>
        )}
        {recipients.map((r) => (
          <View style={s.line} key={r.releaseId + r.userId}>
            <Text variant="label">
              {r.name} · {targetName[r.platform]}
            </Text>
            <Text numberOfLines={2}>{r.body}</Text>
            {r.needsReply && (
              <Text tone="spotlight" variant="caption">
                Check the latest message before replying.
              </Text>
            )}
            {skipping === r ? (
              <View style={s.body}>
                <Field label="Why skip this player?" value={reason} set={explain} limit={240} />
                <Button
                  label="Confirm skip"
                  disabled={!reason.trim()}
                  variant="secondary"
                  loading={action.isPending}
                  onPress={() =>
                    action.mutate(
                      {
                        kind: "skip",
                        revision: r.revision,
                        reason,
                        feedbackId: r.feedbackId,
                        releaseId: r.releaseId,
                      },
                      { onSuccess: () => skip(undefined) },
                    )
                  }
                />
                <Action label="Cancel" onPress={() => skip(undefined)} />
              </View>
            ) : (
              <View style={s.apart}>
                <Action
                  label="Review reply"
                  onPress={() => push({ kind: "thread", id: r.feedbackId, recipient: r })}
                />
                <Action
                  label="Tomorrow"
                  quiet
                  disabled={action.isPending}
                  onPress={() =>
                    action.mutate({
                      kind: "defer",
                      revision: r.revision,
                      feedbackId: r.feedbackId,
                      releaseId: r.releaseId,
                      days: 1,
                    })
                  }
                />
                <Action
                  label="Skip"
                  quiet
                  onPress={() => {
                    skip(r);
                    explain("");
                  }}
                />
              </View>
            )}
          </View>
        ))}
      </View>
    </>
  );
}
