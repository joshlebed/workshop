// Real-admin only. No issue, note, owner or release data travels in a player's messages.
import { z } from "zod";
import type { AdminFeedbackItem } from "./feedback.js";

export const inboxStates = ["open", "player", "team", "closed"] as const;
export const issueStates = ["investigating", "planned", "released", "declined"] as const;
export const taskStages = ["working", "attention", "review", "completed", "failed"] as const;
export const releaseTargets = ["web", "ios"] as const;
export const taskIntents = ["investigate", "fix"] as const;
export type IssueState = (typeof issueStates)[number];
export type InboxState = (typeof inboxStates)[number];
export type Target = (typeof releaseTargets)[number];
export type TaskStage = (typeof taskStages)[number];
export type Intent = (typeof taskIntents)[number];
export type DeskView = "inbox" | "issues" | "followups";
export type InboxFilter = "open" | "waiting" | "closed" | "all";
export type Report = {
  id: string;
  user: { id: string; displayName: string | null; email: string | null };
  body: string;
  createdAt: string;
  state: InboxState;
  revision: number;
  platform: string | null;
  appVersion: string | null;
  screen: string | null;
  waitingSince: string;
  reviewAt: string | null;
  owner: string | null;
  urgent: boolean;
  lastBody: string | null;
  fromAdmin: boolean | null;
  activity: string;
  issueTitle: string | null;
  issueCount: number;
  imageCount: number;
};
export type Issue = {
  id: string;
  title: string;
  summary: string;
  state: IssueState;
  urgent: boolean;
  owner: string | null;
  revision: number;
  updatedAt: string;
  reports: number;
  players: number;
  taskCount: number;
  attention: number;
  followups: number;
};
export type LinkedIssue = { id: string; title: string; follow: boolean; state: IssueState };
export type DeskThread = { item: AdminFeedbackItem; report: Report; issues: LinkedIssue[] };
export type IssueReport = Report & { follow: boolean; images: string[] };
export type IssueTask = {
  taskId: string;
  stage: TaskStage;
  intent: Intent;
  prs: number[];
  updatedAt: string;
};
export type Release = {
  id: string;
  platform: Target;
  proof: string;
  verifiedAt: string;
  active: boolean;
  sent: number;
  skipped: number;
};
export type Followup = {
  releaseId: string;
  proof: string;
  platform: Target;
  issueId: string;
  feedbackId: string;
  userId: string;
  name: string;
  body: string;
  revision: number;
  needsReply: boolean;
};
export type IssueDetails = {
  issue: Issue;
  tasks: IssueTask[];
  reports: IssueReport[];
  releases: Release[];
  pendingBuilds: { id: string; createdAt: string; intent: Intent }[];
  recipients: Followup[];
  buildAvailable: boolean;
};
export type QueuePage = { items: Report[]; next: string | null; counts: Record<DeskView, number> };
export type IssuePage = { items: Issue[]; next: string | null };

const id = z.string().uuid();
const clean = (size: number) =>
  z
    .string()
    .trim()
    .max(size)
    .refine((s) => !s.includes("\0"));
const required = (size: number) => clean(size).min(1);
const revision = z.number().int().nonnegative();
const reports = z
  .array(id)
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length);
const issue = { title: required(120), summary: clean(2000), urgent: z.boolean() };
export const deskActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("triage"),
    id,
    revision,
    state: z.enum(inboxStates),
    reviewAt: z.string().datetime().nullable(),
    claim: z.boolean().optional(),
    adminNote: clean(2000),
  }),
  z.object({ kind: z.literal("create"), ...issue, ids: reports, follow: z.boolean() }),
  z.object({
    kind: z.literal("edit"),
    id,
    revision,
    ...issue,
    state: z.enum(issueStates),
    claim: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("link"),
    id,
    ids: reports,
    follow: z.boolean(),
    replaceFollow: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("unlink"), id, feedbackId: id }),
  z.object({
    kind: z.literal("task"),
    id,
    revision,
    taskId: z.string().regex(/^task_[a-zA-Z0-9_-]{4,74}$/),
    intent: z.enum(taskIntents),
    stage: z.enum(taskStages),
    prs: z.array(z.number().int().positive().max(2147483647)).max(50),
    buildId: id.optional(),
  }),
  z.object({ kind: z.literal("confirmAbsent"), id, revision, buildId: id }),
  z.object({
    kind: z.literal("defer"),
    releaseId: id,
    feedbackId: id,
    revision,
    days: z.union([z.literal(1), z.literal(3), z.literal(7)]),
  }),
  z.object({ kind: z.literal("unlinkTask"), id, revision, taskId: required(80) }),
  z.object({
    kind: z.literal("verify"),
    id,
    revision,
    platform: z.enum(releaseTargets),
    proof: required(500),
  }),
  z.object({ kind: z.literal("rollback"), id, revision, releaseId: id }),
  z.object({
    kind: z.literal("skip"),
    feedbackId: id,
    revision,
    releaseId: id,
    reason: required(240),
  }),
]);
export type DeskAction = z.infer<typeof deskActionSchema>;
