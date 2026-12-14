import { IMAGE_ONLY_PREVIEW } from "@workshop/shared/feedback";
import {
  type DeskAction,
  type DeskThread,
  inboxFilter,
  MAX_REPORTS,
  type QueuePage,
  type Report,
  type TaskGroup,
  type TaskSelection,
  type TopicGroup,
  taskId,
  topicName,
} from "@workshop/shared/feedbackDesk";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  feedback,
  feedbackBuildItems,
  feedbackBuilds,
  feedbackTasks,
  feedbackTopics,
} from "../db/schema.js";
import { toIsoString } from "./dates.js";
import { type ImageUrlFor, loadAdminFeedbackItem } from "./feedback.js";
import { describeBuildRow, getFeedbackBuildConfig } from "./feedbackBuild.js";
import { avatarVersionSql } from "./images.js";
import { pushFixNotices, storeFixNotices } from "./playerMessages.js";
import { type DbClient, executeRows } from "./sql.js";

export const deskQuery = z.object({
  filter: inboxFilter.default("open"),
  q: z.string().trim().max(160).default(""),
  task: z.union([taskId, z.enum(["linked", "unlinked"])]).optional(),
  topic: topicName.optional(),
  player: z.string().uuid().optional(),
  after: z
    .string()
    .regex(/^(?:[012]:)?-?\d{1,15}:[a-f0-9-]{36}$/)
    .optional(),
});
type Query = z.infer<typeof deskQuery>;
const PAGE_SIZE = 40;
const reportColumns = sql`f.id, f.body,f.created_at "createdAt", f.inbox_state state, f.inbox_revision revision, f.screen, f.platform, f.app_version "appVersion",
 coalesce(f.waiting_since,f.created_at) "waitingSince",
 json_build_object('id',users.id,'displayName',users.display_name,'email',users.email,
   'avatarVersion',${avatarVersionSql}) "user",
 cardinality(f.image_keys) + coalesce((select sum(cardinality(m.image_keys))::int
   from player_messages m where m.feedback_id=f.id and m.author_id is not null),0) "imageCount", last.body "lastBody",last.from_admin "fromAdmin", coalesce(last.created_at,f.created_at) activity, topics.names topics,
 links.title "taskLabel", links.n "taskCount"`;
const reportFrom = sql`from feedback f join users on users.id=f.user_id
 left join lateral (select body,from_admin,created_at from player_messages m where m.feedback_id=f.id order by created_at desc,id desc limit 1) last on true
 cross join lateral (select array(select topic from feedback_topics where feedback_id=f.id order by topic) names) topics
 left join lateral (select count(*)::int n,(array_agg(coalesce(t.label,t.task_id) order by t.created_at desc,t.task_id))[1] title
 from feedback_tasks t where t.feedback_id=f.id) links on true`;

function report(r: Report): Report {
  return {
    ...r,
    body: r.body || IMAGE_ONLY_PREVIEW,
    lastBody: r.lastBody === "" ? IMAGE_ONLY_PREVIEW : r.lastBody,
    createdAt: toIsoString(r.createdAt),
    activity: toIsoString(r.activity),
    waitingSince: toIsoString(r.waitingSince),
  };
}
function pattern(q: string) {
  return `%${q.replace(/[\\_%]/g, "\\$&")}%`;
}

// Match the same field we display, including older replies. This join is only
// paid for on search, never on the regular inbox or badge poll.
function findMatch(q: string) {
  if (!q) return sql.empty();
  return sql`join lateral (
    select json_build_object('source',source, 'text',value, 'messageId',mid) hit
    from (
      select 'Message' source, body value, id mid, created_at at_time from player_messages where feedback_id=f.id
      union all select 'Report', f.body, null, f.created_at
      union all select 'Player', users.display_name, null, null
      union all select 'Email', users.email, null, null
      union all select 'Game', title, null, null from games where id=f.game_id
      union all select 'Screen', f.screen, null, null
      union all select 'Version', f.app_version, null, null
      union all select 'Platform', f.platform, null, null
      union all select 'Topic', topic, null, null from feedback_topics where feedback_id=f.id
      union all select 'Task', concat_ws(' ',label, task_id), null, null from feedback_tasks where feedback_id=f.id
      union all select 'Private note', f.admin_note, null, null
    ) candidates where value ilike ${pattern(q)}
    order by at_time desc nulls last,mid desc,source,value limit 1
  ) matches on true`;
}

// The clock starts at the first unanswered player message. A second
// consecutive reply or a private note must not send someone to the back.
const firstUnanswered = sql`coalesce((
  select m.created_at from player_messages m where m.feedback_id=f.id and not m.from_admin
  and (m.created_at,m.id) > (select a.created_at,a.id from player_messages a
    where a.feedback_id=f.id and a.from_admin order by a.created_at desc,a.id desc limit 1)
  order by m.created_at,m.id limit 1
),f.created_at)`;

function taskNameRows(db: DbClient, task: string) {
  return executeRows<{ label: string }>(
    db,
    sql`select label from feedback_tasks
    where task_id=${task} and label is not null order by created_at desc,feedback_id limit 1`,
  );
}

export async function listInbox(
  db: DbClient,
  { filter, after, q, task, topic, player }: Query,
  actor: string,
): Promise<QueuePage> {
  const own = sql`f.user_id=${actor}::uuid`;
  const incoming = sql`last.from_admin is not true`;
  const where = {
    all: sql`true`,
    closed: sql`f.inbox_state='closed'`,
    open: sql`f.inbox_state='open'`,
    inbox: sql`f.inbox_state='open'`,
    "player-last": sql`f.inbox_state='open' and ${incoming}`,
    waiting: sql`f.inbox_state='open' and last.from_admin`,
    players: sql`f.inbox_state='open' and not (${own}) and ${incoming}`,
    replied: sql`f.inbox_state='open' and not (${own}) and last.from_admin`,
    mine: sql`f.inbox_state='open' and ${own}`,
  }[filter];
  const group =
    task === "unlinked"
      ? sql`and links.n=0`
      : task === "linked"
        ? sql`and links.n>0`
        : task
          ? sql`and exists(select 1 from feedback_tasks t where t.feedback_id=f.id and t.task_id=${task})`
          : sql.empty();
  const order = filter === "inbox" || filter === "players";
  const section = order
    ? sql`case when ${own} then 2 when last.from_admin then 1 else 0 end`
    : sql`0`;
  const latest = sql`-floor(extract(epoch from coalesce(last.created_at,f.created_at))*1000)::bigint`;
  const stamp = order
    ? sql`case when ${incoming} and not (${own}) then floor(extract(epoch from ${firstUnanswered})*1000)::bigint else ${latest} end`
    : latest;
  const [id, time, rank] = after?.split(":").reverse() ?? [];
  const modern = ["inbox", "mine", "replied", "players"].includes(filter);
  const [rows, [counts], [taskName]] = await Promise.all([
    executeRows<Report & { rank: number; stamp: string }>(
      db,
      sql`
      select * from (select ${reportColumns},${section} rank,${stamp} stamp
        ${q ? sql`,matches.hit as "match"` : sql.empty()}
        ${reportFrom} ${findMatch(q)}
        where ${where} ${group}
        ${topic ? sql`and ${topic}=any(topics.names)` : sql.empty()}
        ${player ? sql`and f.user_id=${player}` : sql.empty()}
      ) queue
      ${id ? sql`where (rank,stamp,id) > (${rank ?? 0},${time},${id}::uuid)` : sql.empty()}
      order by rank,stamp,id limit ${PAGE_SIZE + 1}`,
    ),
    executeRows<QueuePage["counts"]>(
      db,
      sql`select count(*)::int inbox,
      (count(*) filter (where ${modern ? sql`not (${own}) and` : sql.empty()} (select from_admin from player_messages m where m.feedback_id=f.id order by created_at desc,id desc limit 1) is not true))::int "playerLast"
      ${modern ? sql`, (count(*) filter (where ${own}))::int mine` : sql.empty()}
      from feedback f where inbox_state='open'`,
    ),
    task?.startsWith("task_") ? taskNameRows(db, task) : [],
  ]);
  const end = rows[PAGE_SIZE - 1];
  const sections = ["players", "replied", "mine"] as const;
  return {
    items: rows
      .slice(0, PAGE_SIZE)
      .map(({ stamp, rank, ...r }) =>
        report({ ...r, ...(order ? { section: sections[rank] ?? "mine" } : {}) }),
      ),
    next:
      end && rows.length > PAGE_SIZE
        ? `${order ? `${end.rank}:` : ""}${end.stamp}:${end.id}`
        : null,
    counts: counts ?? { inbox: 0, playerLast: 0 },
    taskLabel: taskName?.label ?? null,
  };
}

export function listTopics(db: DbClient) {
  return executeRows<TopicGroup>(
    db,
    sql`select t.topic,count(*)::int count,count(distinct f.user_id)::int players
 from feedback_topics t join feedback f on f.id=t.feedback_id group by t.topic order by count(*) desc,t.topic`,
  );
}

// Match any label for a task, but always count the entire group.
export function listTaskGroups(db: DbClient, q: string) {
  return executeRows<TaskGroup>(
    db,
    sql`
    select task_id "taskId",
      (array_agg(label order by t.created_at desc,t.feedback_id) filter(where label is not null))[1] label,
      count(*)::int count, (count(*) filter(where f.inbox_state='open'))::int "open"
    from feedback_tasks t join feedback f on f.id=t.feedback_id group by task_id
    ${q ? sql`having task_id ilike ${pattern(q)} or bool_or(label ilike ${pattern(q)})` : sql.empty()}
    order by max(t.created_at) desc,task_id limit 40`,
  );
}

// Only include direct matches. A second task on another report must not
// expand the set of people who can receive this update.
function relatedTo(id: string) {
  return sql`select distinct other.feedback_id from feedback_tasks t
    join feedback_tasks other using(task_id) where t.feedback_id=${id} and other.feedback_id<>${id}`;
}
export async function getDeskThread(
  db: DbClient,
  id: string,
  imageUrl: ImageUrlFor,
): Promise<DeskThread | null> {
  // Snapshot the revision before the messages. A concurrent writer must
  // invalidate this view even if the remaining reads see their change.
  const [row] = await executeRows<Report>(
    db,
    sql`select ${reportColumns} ${reportFrom} where f.id=${id}`,
  );
  if (!row) return null;
  const [item, related] = await Promise.all([
    loadAdminFeedbackItem(db, id, imageUrl),
    executeRows<Report>(
      db,
      sql`select ${reportColumns} ${reportFrom}
      where f.inbox_state<>'closed' and f.id in (${relatedTo(id)})
      order by f.created_at desc,f.id limit ${MAX_REPORTS}`,
    ),
  ]);
  return item
    ? {
        item,
        report: report(row),
        related: related.slice(0, MAX_REPORTS - 1).map(report),
        moreRelated: related.length === MAX_REPORTS,
      }
    : null;
}

export async function getTaskSelection(
  db: DbClient,
  ids: string[],
  imageUrl: ImageUrlFor,
): Promise<TaskSelection | null> {
  const selection = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const [reports, tasks, pending, config] = await Promise.all([
    executeRows<
      Report & { imageKeys: string[]; gameTitle: string | null; periodKey: string | null }
    >(
      db,
      sql`select ${reportColumns},f.image_keys "imageKeys", f.period_key "periodKey", g.title "gameTitle" ${reportFrom}
      left join games g on g.id=f.game_id
      where f.id in (${selection}) order by f.created_at desc,f.id`,
    ),
    executeRows<TaskSelection["tasks"][number]>(
      db,
      sql`select task_id "taskId",
      (array_agg(label order by created_at desc) filter(where label is not null))[1] label,
      count(*)::int count from feedback_tasks where feedback_id in (${selection})
      group by task_id order by max(created_at) desc`,
    ),
    executeRows<TaskSelection["pendingBuilds"][number]>(
      db,
      sql`select b.id,b.created_at "createdAt",array_agg(i.feedback_id) ids
      from feedback_builds b join feedback_build_items i on b.id=i.build_id
      where b.dispatch_status in ('pending','unknown')
      and exists(select 1 from feedback_build_items j where j.build_id=b.id and j.feedback_id in (${selection}))
      group by b.id`,
    ),
    getFeedbackBuildConfig(),
  ]);
  if (reports.length !== ids.length) return null;
  return {
    reports: reports.map((row) => {
      const { item } = describeBuildRow(row, imageUrl);
      const { imageKeys, gameTitle, periodKey, ...rest } = row;
      return {
        ...report(rest),
        body: item.text || IMAGE_ONLY_PREVIEW,
        images: item.images,
        warnings: item.warnings,
      };
    }),
    tasks,
    pendingBuilds: pending.map((b) => ({ ...b, createdAt: toIsoString(b.createdAt) })),
    buildAvailable: !!config,
  };
}

export class DeskConflict extends Error {}
const conflict = () =>
  new DeskConflict("A thread changed. Go back and review it before continuing.");

async function updateRelated(
  db: DbClient,
  a: Extract<DeskAction, { kind: "fixed" | "notifyRelated" | "taskUpdate" }>,
  actor: string,
) {
  const ids = a.reports.map((r) => r.id);
  const first = ids[0];
  if (!first) throw conflict();
  const messages = await db.transaction(async (tx) => {
    // Lock in a stable order across overlapping selections. A late player
    // reply either cancels the whole operation or opens the thread again.
    const rows = await tx
      .select({
        id: feedback.id,
        userId: feedback.userId,
        revision: feedback.inboxRevision,
        state: feedback.inboxState,
      })
      .from(feedback)
      .where(inArray(feedback.id, ids))
      .orderBy(feedback.id)
      .for("update");
    if (
      rows.length !== ids.length ||
      rows.some(
        (r) =>
          r.state === "closed" || r.revision !== a.reports.find((x) => x.id === r.id)?.revision,
      )
    )
      throw conflict();
    if (a.kind === "taskUpdate") {
      // A thread with two tasks must never bridge the two recipient lists.
      const linked = await tx
        .select({ id: feedbackTasks.feedbackId })
        .from(feedbackTasks)
        .where(and(eq(feedbackTasks.taskId, a.taskId), inArray(feedbackTasks.feedbackId, ids)));
      if (
        linked.length !== ids.length ||
        rows.some((r) => r.userId === actor) ||
        new Set(rows.map((r) => r.userId)).size !== rows.length
      )
        throw conflict();
    } else if (ids.length > 1) {
      const related = await executeRows<{ feedback_id: string }>(tx, relatedTo(first));
      const linked = new Set(related.map((r) => r.feedback_id));
      if (ids.slice(1).some((id) => !linked.has(id))) throw conflict();
    }
    await tx
      .update(feedback)
      .set({
        // Preserve the old work outcome only for clients explicitly marking a fix.
        ...(a.kind === "fixed" ? { status: "done", inboxState: "closed" } : {}),
        inboxRevision: sql`inbox_revision+1`,
        updatedAt: new Date(),
      })
      .where(inArray(feedback.id, ids));
    if (!a.body) return [];
    // Use the active thread first, then the most recent selected thread per player.
    const recipients = new Map<string, string>();
    for (const id of ids) {
      const row = rows.find((r) => r.id === id);
      if (row && !recipients.has(row.userId)) recipients.set(row.userId, id);
    }
    return storeFixNotices(tx, {
      adminId: actor,
      body: a.body,
      recipients: Array.from(recipients, ([userId, feedbackId]) => ({ userId, feedbackId })),
    });
  });
  if (messages.length) await pushFixNotices(db, messages, a.body);
  return { id: first, notified: messages.length };
}

export async function performDeskAction(db: DbClient, a: DeskAction, actor: string) {
  if ("body" in a) return updateRelated(db, a, actor);
  return db.transaction(async (tx) => {
    if (a.kind === "triage" || a.kind === "move") {
      const reports = a.kind === "move" ? a.reports : [a];
      const first = reports[0];
      if (!first) throw conflict();
      // Lock in the same order as fix batches. A stale selection moves nothing.
      const ids = reports.map((r) => r.id);
      const rows = await tx
        .select({ id: feedback.id, revision: feedback.inboxRevision })
        .from(feedback)
        .where(inArray(feedback.id, ids))
        .orderBy(feedback.id)
        .for("update");
      if (
        rows.length !== reports.length ||
        rows.some((r) => r.revision !== reports.find((x) => x.id === r.id)?.revision)
      )
        throw conflict();
      await tx
        .update(feedback)
        .set({
          inboxState: a.state,
          ...(a.kind === "triage" ? { adminNote: a.adminNote || null } : {}),
          waitingSince: sql`case when inbox_state=${a.state} then waiting_since else now() end`,
          inboxRevision: sql`inbox_revision+1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            inArray(feedback.id, ids),
            a.kind === "move" ? sql`inbox_state<>${a.state}` : undefined,
          ),
        );
      return { id: first.id };
    }
    if (a.kind === "topic") {
      const rows = await tx
        .select({ id: feedback.id })
        .from(feedback)
        .where(inArray(feedback.id, a.ids))
        .orderBy(feedback.id)
        .for("update");
      if (rows.length !== a.ids.length) throw conflict();
      const changed = a.remove
        ? await tx
            .delete(feedbackTopics)
            .where(
              and(eq(feedbackTopics.topic, a.topic), inArray(feedbackTopics.feedbackId, a.ids)),
            )
            .returning()
        : await tx
            .insert(feedbackTopics)
            .values(a.ids.map((feedbackId) => ({ feedbackId, topic: a.topic })))
            .onConflictDoNothing()
            .returning();
      return { id: a.ids[0], changed: changed.map((x) => x.feedbackId) };
    }
    if (a.kind === "renameTask" || a.kind === "link") {
      // Task labels are shared across links, including a concurrently pasted ID.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${a.taskId},0))`);
    }
    if (a.kind === "renameTask") {
      const rows = await tx
        .update(feedbackTasks)
        .set({ label: a.label })
        .where(eq(feedbackTasks.taskId, a.taskId))
        .returning();
      if (!rows.length) throw conflict();
      return { id: a.taskId };
    }
    if (a.kind === "unlink") {
      await tx
        .select({ id: feedback.id })
        .from(feedback)
        .where(eq(feedback.id, a.id))
        .for("update");
      await tx
        .delete(feedbackTasks)
        .where(and(eq(feedbackTasks.feedbackId, a.id), eq(feedbackTasks.taskId, a.taskId)));
      return { id: a.id };
    }
    if (a.buildId) {
      const accepted = a.kind === "link";
      const [build] = await tx
        .update(feedbackBuilds)
        .set({
          dispatchStatus: accepted ? "accepted" : "rejected",
          taskId: accepted ? a.taskId : null,
          taskIds: accepted ? [a.taskId] : [],
          reconciledAt: new Date(),
          reconciledBy: actor,
        })
        .where(
          and(
            eq(feedbackBuilds.id, a.buildId),
            sql`(dispatch_status='unknown' or (dispatch_status='pending' and created_at < now()-interval '5 minutes'))`,
          ),
        )
        .returning({ id: feedbackBuilds.id });
      if (!build)
        throw new DeskConflict(
          "This request is still running or was already reviewed. Check again in a few minutes.",
        );
      if (a.kind === "confirmAbsent") return build;
      const items = await tx
        .select({ id: feedbackBuildItems.feedbackId })
        .from(feedbackBuildItems)
        .where(eq(feedbackBuildItems.buildId, build.id));
      if (items.length !== a.ids.length || items.some((item) => !a.ids.includes(item.id)))
        throw conflict();
    }
    if (a.kind !== "link") throw conflict();
    const rows = await tx
      .select({ id: feedback.id })
      .from(feedback)
      .where(inArray(feedback.id, a.ids))
      .orderBy(feedback.id)
      .for("update");
    if (rows.length !== a.ids.length) throw conflict();
    const [existing] = await taskNameRows(tx, a.taskId);
    const label = existing?.label || a.label || null;
    if (label && !existing) {
      await tx.update(feedbackTasks).set({ label }).where(eq(feedbackTasks.taskId, a.taskId));
    }
    await tx
      .insert(feedbackTasks)
      .values(a.ids.map((feedbackId) => ({ feedbackId, taskId: a.taskId, label })))
      .onConflictDoNothing();
    return { id: a.taskId };
  });
}
