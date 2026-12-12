import type {
  DeskAction,
  DeskThread,
  Followup,
  Issue,
  IssueDetails,
  IssuePage,
  IssueReport,
  IssueTask,
  QueuePage,
  Release,
  Report,
} from "@workshop/shared/feedbackDesk";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import {
  feedback,
  feedbackBuilds,
  feedbackFollowups,
  feedbackIssueReports,
  feedbackIssues,
  feedbackIssueTasks,
  feedbackReleases,
} from "../db/schema.js";
import { toIsoOrNull, toIsoString } from "./dates.js";
import { type ImageUrlFor, loadAdminFeedbackItem } from "./feedback.js";
import { getFeedbackBuildConfig } from "./feedbackBuild.js";
import { isFeedbackImageKey } from "./feedbackImages.js";
import { type DbClient, executeRows } from "./sql.js";

export const deskQuery = z.object({
  filter: z.enum(["open", "waiting", "closed", "all", "issues", "followups"]).default("open"),
  q: z.string().trim().max(160).default(""),
  after: z
    .string()
    .regex(/^[01]:-?\d{1,15}:[a-f0-9-]{36}$/)
    .optional(),
});
type Query = z.infer<typeof deskQuery>;
const PAGE_SIZE = 40;
const due = sql`(f.inbox_state = 'open' or (f.inbox_state in ('player','team') and f.review_at<=now()))`;
// One private update per release and account. Prefer the newest matching
// thread when a player sent the same feedback multiple times.
const eligible = sql`select distinct on (r.id,f.user_id) r.id "releaseId", r.proof, r.platform, r.issue_id "issueId",
 f.id "feedbackId", f.user_id "userId", coalesce(u.display_name,'Player') "name",f.body,
 f.inbox_revision revision, coalesce(${due},false) "needsReply"
 from feedback_releases r
 join feedback_issue_reports l on l.issue_id=r.issue_id and l.follow
 join feedback f on f.id=l.feedback_id and f.platform=r.platform
 join users u on u.id=f.user_id
 left join feedback_followups h on h.user_id=f.user_id and h.release_id=r.id
 where r.active and (h.user_id is null or h.deferred_until<=now())
 order by r.id,f.user_id,f.created_at desc,f.id desc`;
const issueColumns = sql`i.id,i.title,i.summary,i.state,i.urgent,i.revision,
 owner.display_name "owner",i.updated_at "updatedAt",
 (select count(*)::int from feedback_issue_reports l where l.issue_id=i.id) reports,
 (select count(distinct f.user_id)::int from feedback_issue_reports l join feedback f on f.id=l.feedback_id where l.issue_id=i.id) players,
 (select count(*)::int from feedback_issue_tasks t where t.issue_id=i.id) "taskCount",
 (select count(*)::int from feedback_issue_tasks t where t.issue_id=i.id and t.stage in ('review','attention','failed'))
 + (select count(*)::int from feedback_builds b where b.issue_id=i.id and b.dispatch_status in ('unknown','pending')) attention,
 coalesce(p.n,0) followups`;
const issueFrom = sql`from feedback_issues i left join users owner on owner.id=i.owner_id
 left join (select "issueId", count(*)::int n from (${eligible}) recipients group by "issueId") p on i.id=p."issueId"`;

const reportColumns = sql`f.id, f.body,f.created_at "createdAt", f.inbox_state state, f.inbox_revision revision, f.screen, f.platform, f.app_version "appVersion",
 coalesce(f.waiting_since,f.created_at) "waitingSince",f.review_at "reviewAt",owner.display_name "owner",
 json_build_object('id',u.id,'displayName',u.display_name,'email',u.email) "user",
 cardinality(f.image_keys) "imageCount", last.body "lastBody",last.from_admin "fromAdmin", coalesce(last.created_at,f.created_at) activity,
 coalesce(links.urgent,false) urgent, links.title "issueTitle", links.n "issueCount"`;
const reportFrom = sql`from feedback f join users u on u.id=f.user_id left join users owner on owner.id=f.assigned_to
 left join lateral (select body,from_admin,created_at from player_messages m where m.feedback_id=f.id order by created_at desc,id desc limit 1) last on true
 left join lateral (select count(*)::int n,(array_agg(i.title order by i.updated_at desc))[1] title,
 bool_or(i.urgent and i.state not in ('released','declined')) urgent from feedback_issue_reports l join feedback_issues i on i.id=l.issue_id where l.feedback_id=f.id) links on true`;

function report<T extends Report>(r: T): T {
  return {
    ...r,
    createdAt: toIsoString(r.createdAt),
    activity: toIsoString(r.activity),
    waitingSince: toIsoString(r.waitingSince),
    reviewAt: toIsoOrNull(r.reviewAt),
  };
}
function pattern(q: string) {
  return `%${q.replace(/[\\_%]/g, "\\$&")}%`;
}

// Stable seek pagination with an ID tiebreaker for bursts in the same millisecond.
async function page<T extends { id: string }>(
  db: DbClient,
  source: SQL,
  after: string | undefined,
) {
  const [rank, stamp, id] = after?.split(":") ?? [];
  const rows = await executeRows<T & { bucket: number; stamp: string }>(
    db,
    sql`
 select * from (${source}) queue
 ${id ? sql`where (bucket,stamp,id) > (${Number(rank)},${stamp}::bigint,${id}::uuid)` : sql.empty()}
 order by bucket,stamp,id limit ${PAGE_SIZE + 1}`,
  );
  const end = rows[PAGE_SIZE - 1];
  const next = end && rows.length > PAGE_SIZE ? `${end.bucket}:${end.stamp}:${end.id}` : null;
  return { items: rows.slice(0, PAGE_SIZE).map(({ bucket, stamp, ...row }) => row), next };
}
export async function listInbox(db: DbClient, { filter, after, q }: Query): Promise<QueuePage> {
  const where =
    filter === "open"
      ? due
      : filter === "waiting"
        ? sql`f.inbox_state in ('player','team') and (f.review_at is null or f.review_at>now())`
        : filter === "closed"
          ? sql`f.inbox_state='closed'`
          : sql`true`;
  const search = q
    ? sql`and (f.body ilike ${pattern(q)} or u.display_name ilike ${pattern(q)} or u.email ilike ${pattern(q)} or f.screen ilike ${pattern(q)} or f.app_version ilike ${pattern(q)}
  or exists(select 1 from games g where g.id=f.game_id and g.title ilike ${pattern(q)})
  or exists(select 1 from player_messages m where m.feedback_id=f.id and m.body ilike ${pattern(q)})
  or exists(select 1 from feedback_issue_reports j join feedback_issues i on i.id=j.issue_id where j.feedback_id=f.id and i.title ilike ${pattern(q)}))`
    : sql.empty();
  const time =
    filter === "open"
      ? sql`coalesce(f.review_at,f.waiting_since,f.created_at)`
      : sql`coalesce(last.created_at,f.created_at)`;
  const [result, [counts]] = await Promise.all([
    page<Report>(
      db,
      sql`select ${reportColumns},
 case when links.urgent or f.review_at<=now() then 0 else 1 end bucket,
 floor(extract(epoch from ${time})*1000)::bigint * ${filter === "open" ? 1 : -1}::integer stamp
 ${reportFrom} where ${where} ${search}`,
      after,
    ),
    executeRows<QueuePage["counts"]>(
      db,
      sql`select
 (select count(*)::int from feedback f where ${due}) inbox,
 (select count(*)::int from feedback_issues where state in ('investigating','planned')) issues,
 (select count(*)::int from (${eligible}) recipients) followups`,
    ),
  ]);
  return {
    items: result.items.map(report),
    next: result.next,
    counts: counts ?? { inbox: 0, issues: 0, followups: 0 },
  };
}
export async function listIssues(db: DbClient, { after, q, filter }: Query): Promise<IssuePage> {
  const result = await page<Issue>(
    db,
    sql`select ${issueColumns},
 case when i.state in ('investigating','planned') and (i.urgent
 or exists(select 1 from feedback_issue_tasks t where t.issue_id=i.id and t.stage in ('review','attention','failed'))
 or exists(select 1 from feedback_builds b where b.issue_id=i.id and b.dispatch_status in ('unknown','pending'))) then 0 else 1 end bucket,
 -floor(extract(epoch from i.updated_at)*1000)::bigint stamp
 ${issueFrom} where true ${filter === "followups" ? sql`and p.n>0` : sql.empty()}
 ${q ? sql`and (i.title ilike ${pattern(q)} or exists(select 1 from feedback_issue_reports l join feedback f on f.id=l.feedback_id left join games g on g.id=f.game_id where l.issue_id=i.id and (f.body ilike ${pattern(q)} or f.app_version ilike ${pattern(q)} or f.screen ilike ${pattern(q)} or g.title ilike ${pattern(q)})) or i.summary ilike ${pattern(q)} or exists(select 1 from feedback_issue_tasks t where t.issue_id=i.id and (t.task_id ilike ${pattern(q)} or array_to_string(t.prs,',') ilike ${pattern(q)})))` : sql.empty()}`,
    after,
  );
  return {
    items: result.items.map((r) => ({ ...r, updatedAt: toIsoString(r.updatedAt) })),
    next: result.next,
  };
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
  const [item, issues] = await Promise.all([
    loadAdminFeedbackItem(db, id, imageUrl),
    executeRows<DeskThread["issues"][number]>(
      db,
      sql`select i.id,i.title,l.follow,i.state from feedback_issue_reports l join feedback_issues i on i.id=l.issue_id where l.feedback_id=${id} order by i.updated_at desc`,
    ),
  ]);
  return item ? { item, report: report(row), issues } : null;
}
export async function getDeskIssue(
  db: DbClient,
  id: string,
  imageUrl: ImageUrlFor,
): Promise<IssueDetails | null> {
  const [[issue], reports, tasks, releases, recipients, pendingBuilds, config] = await Promise.all([
    executeRows<Issue>(db, sql`select ${issueColumns} ${issueFrom} where i.id=${id}`),
    executeRows<IssueReport & { keys: string[] }>(
      db,
      sql`select ${reportColumns},f.image_keys keys,l.follow ${reportFrom} join feedback_issue_reports l on l.feedback_id=f.id where l.issue_id=${id} order by f.created_at desc,f.id`,
    ),
    executeRows<IssueTask>(
      db,
      sql`select task_id "taskId", intent,stage,prs,updated_at "updatedAt" from feedback_issue_tasks where issue_id=${id} order by updated_at desc`,
    ),
    executeRows<Release>(
      db,
      sql`select r.id, r.platform,r.proof,r.active,r.verified_at "verifiedAt",
 count(h.user_id) filter(where skipped_reason is null and deferred_until is null)::int sent,count(h.user_id) filter(where skipped_reason is not null)::int skipped
 from feedback_releases r left join feedback_followups h on h.release_id=r.id where r.issue_id=${id} group by r.id order by r.verified_at desc`,
    ),
    executeRows<Followup>(
      db,
      sql`select * from (${eligible}) recipients where "issueId"=${id} order by "name","userId"`,
    ),
    executeRows<IssueDetails["pendingBuilds"][number]>(
      db,
      sql`select id,created_at "createdAt",intent from feedback_builds where issue_id=${id} and dispatch_status in ('pending','unknown')`,
    ),
    getFeedbackBuildConfig(),
  ]);
  if (!issue) return null;
  return {
    issue: { ...issue, updatedAt: toIsoString(issue.updatedAt) },
    reports: reports.map(({ keys, ...r }) => ({
      ...report(r),
      images: keys.filter(isFeedbackImageKey).map(imageUrl),
    })),
    tasks: tasks.map((t) => ({ ...t, updatedAt: toIsoString(t.updatedAt) })),
    releases: releases.map((r) => ({ ...r, verifiedAt: toIsoString(r.verifiedAt) })),
    recipients,
    pendingBuilds: pendingBuilds.map((b) => ({ ...b, createdAt: toIsoString(b.createdAt) })),
    buildAvailable: !!config,
  };
}

// Transaction conflicts surface as a reload prompt, never as a duplicate push.
export class DeskConflict extends Error {}
const conflict = () => new DeskConflict("This changed since you opened it. Refresh and try again.");

// Called within the same transaction as the message insert (or explicit skip).
export async function finishFollowup(
  tx: DbClient,
  releaseId: string,
  feedbackId: string,
  actor: string,
  skippedReason?: string,
  deferredUntil?: Date,
) {
  await executeRows(tx, sql`select id from feedback_releases where id=${releaseId} for update`);
  const [recipient] = await executeRows<Followup>(
    tx,
    sql`select * from (${eligible}) recipients where "releaseId"=${releaseId} and "feedbackId"=${feedbackId}`,
  );
  if (!recipient) throw conflict();
  const fields = {
    handledBy: actor,
    skippedReason: skippedReason ?? null,
    deferredUntil: deferredUntil ?? null,
    createdAt: new Date(),
  };
  const inserted = await tx
    .insert(feedbackFollowups)
    .values({ releaseId, userId: recipient.userId, ...fields })
    .onConflictDoUpdate({
      target: [feedbackFollowups.releaseId, feedbackFollowups.userId],
      set: fields,
      setWhere: sql`feedback_followups.deferred_until<=now()`,
    })
    .returning();
  if (!inserted.length) throw conflict();
}

export async function performDeskAction(
  db: DbClient,
  action: DeskAction,
  actor: string,
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const a = action;
    if (a.kind === "skip" || a.kind === "defer") {
      const [row] = await tx
        .select({ id: feedback.id })
        .from(feedback)
        .where(and(eq(feedback.id, a.feedbackId), eq(feedback.inboxRevision, a.revision)))
        .for("update");
      if (!row) throw conflict();
      await finishFollowup(
        tx,
        a.releaseId,
        a.feedbackId,
        actor,
        a.kind === "skip" ? a.reason : undefined,
        a.kind === "defer" ? new Date(Date.now() + a.days * 86400000) : undefined,
      );
      return row;
    }
    if (a.kind === "triage") {
      if (a.state === "team" && !a.reviewAt)
        throw new DeskConflict("Set a check-in date for the team.");
      const waiting = a.state === "team" || a.state === "player";
      if (waiting && a.reviewAt && new Date(a.reviewAt).getTime() <= Date.now())
        throw new DeskConflict("Choose a future date.");
      const [row] = await tx
        .update(feedback)
        .set({
          inboxState: a.state,
          reviewAt: waiting && a.reviewAt ? new Date(a.reviewAt) : null,
          assignedTo: a.state === "team" || a.claim ? actor : a.claim === false ? null : undefined,
          adminNote: a.adminNote || null,
          waitingSince: sql`case when inbox_state = ${a.state} then waiting_since else now() end`,
          inboxRevision: sql`inbox_revision+1`,
          updatedAt: new Date(),
        })
        .where(and(eq(feedback.id, a.id), eq(feedback.inboxRevision, a.revision)))
        .returning({ id: feedback.id });
      if (!row) throw conflict();
      return row;
    }
    let id: string;
    if (a.kind === "create") {
      const [row] = await tx
        .insert(feedbackIssues)
        .values({ title: a.title, summary: a.summary, urgent: a.urgent, ownerId: actor })
        .returning({ id: feedbackIssues.id });
      if (!row) throw conflict();
      id = row.id;
    } else {
      id = a.id;
      const [row] = await tx
        .update(feedbackIssues)
        .set({
          updatedAt: new Date(),
          revision: sql`revision+1`,
          ...(a.kind === "edit"
            ? {
                title: a.title,
                summary: a.summary,
                state: a.state,
                urgent: a.urgent,
                ownerId: a.claim === undefined ? undefined : a.claim ? actor : null,
              }
            : {}),
          ...(a.kind === "rollback" ? { state: "investigating" } : {}),
        })
        .where(
          and(
            eq(feedbackIssues.id, id),
            "revision" in a ? eq(feedbackIssues.revision, a.revision) : undefined,
          ),
        )
        .returning();
      if (!row) throw conflict();
    }
    switch (a.kind) {
      case "edit": {
        if (a.state === "released") {
          const unverified = await executeRows(
            tx,
            sql`select 1 where not exists(select 1 from feedback_releases where issue_id=${id} and active)
 or exists(select 1 from feedback_issue_reports l join feedback f on f.id=l.feedback_id where l.issue_id=${id} and f.platform in ('ios','web')
 and not exists(select 1 from feedback_releases r where r.issue_id=${id} and r.platform=f.platform and r.active))`,
          );
          if (unverified.length)
            throw new DeskConflict("Verify each affected platform before marking this released.");
        }
        break;
      }
      case "create":
      case "link": {
        if (!a.ids.length) break;
        const rows = await tx
          .select({ id: feedback.id })
          .from(feedback)
          .where(inArray(feedback.id, a.ids));
        if (rows.length !== a.ids.length) throw conflict();
        const insert = tx
          .insert(feedbackIssueReports)
          .values(a.ids.map((feedbackId) => ({ issueId: id, feedbackId, follow: a.follow })));
        // Re-linking a batch should never silently cancel earlier promises.
        if (a.kind === "link" && a.replaceFollow) {
          await insert.onConflictDoUpdate({
            target: [feedbackIssueReports.issueId, feedbackIssueReports.feedbackId],
            set: { follow: a.follow },
          });
        } else if (a.follow) {
          await insert.onConflictDoUpdate({
            target: [feedbackIssueReports.issueId, feedbackIssueReports.feedbackId],
            set: { follow: true },
          });
        } else await insert.onConflictDoNothing();
        // Reopen the issue if a newly affected platform has no live fix.
        await tx.execute(sql`update feedback_issues set state='investigating' where id=${id} and state='released'
         and exists(select 1 from feedback_issue_reports l join feedback f on f.id=l.feedback_id where l.issue_id=${id} and f.platform in ('ios','web')
          and not exists(select 1 from feedback_releases r where r.issue_id=${id} and r.platform=f.platform and r.active))`);
        break;
      }
      case "unlink":
        await tx
          .delete(feedbackIssueReports)
          .where(
            and(
              eq(feedbackIssueReports.issueId, id),
              eq(feedbackIssueReports.feedbackId, a.feedbackId),
            ),
          );
        break;
      case "confirmAbsent": {
        // Never clear an in-flight request. A stale pending record can be
        // reconciled only after the Lambda timeout has long passed.
        const [cleared] = await tx
          .update(feedbackBuilds)
          .set({ dispatchStatus: "rejected", reconciledBy: actor, reconciledAt: new Date() })
          .where(
            and(
              eq(feedbackBuilds.issueId, id),
              eq(feedbackBuilds.id, a.buildId),
              sql`(dispatch_status='unknown' or (dispatch_status='pending' and created_at < now()-interval '5 minutes'))`,
            ),
          )
          .returning();
        if (!cleared)
          throw new DeskConflict(
            "This request is still starting or was already resolved. Refresh and check again.",
          );
        break;
      }
      case "task": {
        if (a.buildId) {
          const [same] = await tx
            .update(feedbackBuilds)
            .set({
              taskId: a.taskId,
              taskIds: [a.taskId],
              dispatchStatus: "accepted",
              reconciledAt: new Date(),
              reconciledBy: actor,
            })
            .where(
              and(
                eq(feedbackBuilds.issueId, id),
                eq(feedbackBuilds.id, a.buildId),
                sql`(dispatch_status='unknown' or (dispatch_status='pending' and created_at < now()-interval '5 minutes'))`,
              ),
            )
            .returning();
          if (!same) throw conflict();
        }
        const fields = {
          stage: a.stage,
          intent: a.intent,
          prs: [...new Set(a.prs)],
          updatedAt: new Date(),
        };
        await tx
          .insert(feedbackIssueTasks)
          .values({ issueId: id, taskId: a.taskId, ...fields })
          .onConflictDoUpdate({
            target: [feedbackIssueTasks.issueId, feedbackIssueTasks.taskId],
            set: fields,
          });
        break;
      }
      case "unlinkTask":
        await tx
          .delete(feedbackIssueTasks)
          .where(and(eq(feedbackIssueTasks.issueId, id), eq(feedbackIssueTasks.taskId, a.taskId)));
        break;
      case "verify": {
        const [release] = await tx
          .insert(feedbackReleases)
          .values({ issueId: id, verifiedBy: actor, proof: a.proof, platform: a.platform })
          .onConflictDoNothing()
          .returning();
        if (!release) throw new DeskConflict("This platform already has a verified release.");
        break;
      }
      case "rollback": {
        const [release] = await tx
          .update(feedbackReleases)
          .set({ active: false })
          .where(
            and(
              eq(feedbackReleases.issueId, id),
              eq(feedbackReleases.id, a.releaseId),
              eq(feedbackReleases.active, true),
            ),
          )
          .returning();
        if (!release) throw conflict();
        break;
      }
    }
    return { id };
  });
}
