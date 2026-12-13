// Real-admin only. Task links and internal notes never appear in the player's thread.

import { type AdminFeedbackItem, PLAYER_MESSAGE_MAX_LENGTH } from "@workshop/shared/feedback";
import { z } from "zod";

export const inboxStates = ["open", "closed"] as const;
export type InboxState = (typeof inboxStates)[number];
// "open", "player-last" and "waiting" keep old clients and bookmarks working.
export const inboxFilter = z.enum([
  "inbox",
  "players",
  "mine",
  "replied",
  "closed",
  "all",
  "open",
  "player-last",
  "waiting",
]);
export type InboxFilter = z.infer<typeof inboxFilter>;
export type TopicGroup = { topic: string; count: number; players: number };
export type Match = { source: string; text: string; messageId: string | null };

export type Report = {
  id: string;
  user: {
    id: string;
    displayName: string | null;
    email: string | null;
    avatarVersion?: string | null;
  };
  body: string;
  createdAt: string;
  state: InboxState;
  revision: number;
  platform: string | null;
  appVersion: string | null;
  screen: string | null;
  waitingSince: string;
  lastBody: string | null;
  fromAdmin: boolean | null;
  activity: string;
  taskLabel: string | null;
  taskCount: number;
  imageCount: number;
  topics: string[];
  match?: Match | null;
  section?: "players" | "replied" | "mine";
};
export type DeskThread = {
  item: AdminFeedbackItem;
  report: Report;
  related: Report[];
  moreRelated: boolean;
};
export type TaskSelection = {
  reports: (Report & { images: string[]; warnings?: string[] })[];
  tasks: { taskId: string; label: string | null; count: number }[];
  pendingBuilds: { id: string; createdAt: string; ids: string[] }[];
  buildAvailable: boolean;
};
export type TaskGroup = { taskId: string; label: string | null; count: number; open: number };
export type QueuePage = {
  items: Report[];
  next: string | null;
  counts: { inbox: number; playerLast: number; mine?: number };
  taskLabel?: string | null;
};

const id = z.string().uuid();
const clean = (size: number) =>
  z
    .string()
    .trim()
    .max(size)
    .refine((s) => !s.includes("\0"));
const revision = z.number().int().nonnegative();
export const MAX_REPORTS = 50;
export const reportIds = z
  .array(id)
  .min(1)
  .max(MAX_REPORTS)
  .refine((ids) => new Set(ids).size === ids.length);
export const taskId = z.string().regex(/^task_[a-zA-Z0-9_-]{4,195}$/);

export function parseTaskId(value: string) {
  const raw = value.trim();
  const match = /^https:\/\/niteshift\.dev\/(?:[\w.-]+\/)*(task_[\w-]+)\/?(?:[?#].*)?$/.exec(raw);
  return taskId.safeParse(match?.[1] ?? raw).data;
}

export const topicName = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^\p{Cc}]+$/u)
  .transform((s) => s.replace(/\s+/g, " ").toLowerCase())
  .pipe(z.string().max(48));
const reportVersions = z
  .array(z.object({ id, revision }))
  .min(1)
  .max(MAX_REPORTS)
  .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length);

export const deskActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("move"), reports: reportVersions, state: z.enum(inboxStates) }),
  z.object({
    kind: z.literal("triage"),
    id,
    revision,
    state: z.enum(inboxStates),
    adminNote: clean(2000),
  }),
  z.object({
    kind: z.literal("link"),
    ids: reportIds,
    taskId,
    label: clean(100),
    buildId: id.optional(),
  }),
  z.object({ kind: z.literal("unlink"), id, taskId }),
  z.object({ kind: z.literal("topic"), ids: reportIds, topic: topicName, remove: z.boolean() }),
  z.object({ kind: z.literal("renameTask"), taskId, label: clean(60).min(1) }),
  z.object({
    kind: z.literal("taskUpdate"),
    taskId,
    reports: reportVersions,
    body: clean(PLAYER_MESSAGE_MAX_LENGTH).min(1),
  }),
  z.object({ kind: z.literal("confirmAbsent"), buildId: id }),
  z.object({
    kind: z.literal("notifyRelated"),
    reports: reportVersions,
    body: clean(PLAYER_MESSAGE_MAX_LENGTH).refine((body) => body.length > 0),
  }),
  // Compatibility for clients with a combined close and notify action.
  z.object({
    kind: z.literal("fixed"),
    reports: reportVersions,
    body: clean(PLAYER_MESSAGE_MAX_LENGTH),
  }),
]);
export type DeskAction = z.infer<typeof deskActionSchema>;
