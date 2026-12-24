// In-app feedback: what a signed-in person writes in HighScore's Feedback
// sheet, and the admin dashboard's triage list over it. One module owns the
// validation, the write, and the admin read/update; the routes
// (`routes/v1/feedback.ts`, `/v1/admin/feedback*` in `routes/v1/admin.ts`)
// only gate and call in.
//
// The text is private to the operator, so it is not run through the content
// filter. The context fields (`screen`, `gameId`, `periodKey`, `commitSha`,
// `updateId`) are best effort: a missing, malformed or stale one is stored as NULL and never
// refuses the feedback.

import type {
  AdminFeedbackItem,
  AdminFeedbackListResponse,
  FeedbackSort,
  FeedbackStatus,
} from "@workshop/shared/feedback";
import {
  FEEDBACK_MAX_LENGTH,
  FEEDBACK_NOTE_MAX_LENGTH,
  FEEDBACK_PAGE_SIZE,
  FEEDBACK_SORTS,
  FEEDBACK_STATUSES,
} from "@workshop/shared/feedback";
import { and, asc, desc, eq, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { feedback, games, playerMessages, users } from "../db/schema.js";
import { toIsoString } from "./dates.js";
import { getFeedbackBuildConfig, loadBuildRefs } from "./feedbackBuild.js";
import { feedbackContentFields, hasFeedbackContent, isFeedbackImageKey } from "./feedbackImages.js";
import { loadFeedbackThreads } from "./playerMessages.js";
import { requestOriginColumns } from "./requestContext.js";
import { periodKeySchema } from "./scoreSchemas.js";
import type { DbClient } from "./sql.js";

const SCREEN_MAX_LENGTH = 200;

/** Postgres `text` refuses a NUL byte; drop it instead of failing the write. */
function withoutNul(value: string): string {
  return value.replaceAll("\u0000", "");
}

export const createFeedbackSchema = (authorId: string) =>
  z
    .object({
      ...feedbackContentFields(authorId, FEEDBACK_MAX_LENGTH),
      // Context never fails the request: anything unusable becomes "unknown".
      screen: z
        .string()
        .transform((s) => withoutNul(s).trim().slice(0, SCREEN_MAX_LENGTH) || undefined)
        .optional()
        .catch(undefined),
      gameId: z.string().uuid().optional().catch(undefined),
      periodKey: periodKeySchema.optional().catch(undefined),
      commitSha: z
        .string()
        .regex(/^[0-9a-f]{40}$/i)
        .toLowerCase()
        .optional()
        .catch(undefined),
      updateId: z.guid().toLowerCase().optional().catch(undefined),
    })
    .refine(hasFeedbackContent, "feedback is empty");

export type CreateFeedbackInput = z.infer<ReturnType<typeof createFeedbackSchema>>;

export interface CreatedFeedback {
  id: string;
  body: string;
  screen: string | null;
  gameTitle: string | null;
  periodKey: string | null;
  imageCount: number;
}

/** Store one feedback message written by `authorId`. */
export async function createFeedback(
  db: DbClient,
  authorId: string,
  input: CreateFeedbackInput,
): Promise<CreatedFeedback> {
  // A game id the client had cached may be gone (merged or deleted); the
  // foreign key would refuse the whole row, so resolve it first.
  let game: { id: string; title: string } | null = null;
  if (input.gameId) {
    const [row] = await db
      .select({ id: games.id, title: games.title })
      .from(games)
      .where(eq(games.id, input.gameId))
      .limit(1);
    game = row ?? null;
  }
  const { imageKeys } = input;
  const [created] = await db
    .insert(feedback)
    .values({
      userId: authorId,
      body: input.body,
      screen: input.screen ?? null,
      gameId: game?.id ?? null,
      periodKey: input.periodKey ?? null,
      imageKeys,
      commitSha: input.commitSha ?? null,
      updateId: input.updateId ?? null,
      ...requestOriginColumns(),
    })
    .returning({ id: feedback.id });
  if (!created) throw new Error("feedback insert returned no row");
  return {
    id: created.id,
    body: input.body,
    screen: input.screen ?? null,
    gameTitle: game?.title ?? null,
    periodKey: input.periodKey ?? null,
    imageCount: imageKeys.length,
  };
}

// --- Admin triage -----------------------------------------------------------

export const adminFeedbackQuerySchema = z.object({
  status: z.enum(FEEDBACK_STATUSES).optional(),
  needsReply: z.literal("1").optional(),
  sort: z.enum(FEEDBACK_SORTS).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

export const updateFeedbackSchema = z
  .object({
    status: z.enum(FEEDBACK_STATUSES).optional(),
    adminNote: z
      .string()
      .transform((s) => withoutNul(s).trim())
      .pipe(z.string().max(FEEDBACK_NOTE_MAX_LENGTH, "note is too long"))
      .nullable()
      .optional(),
  })
  .refine((v) => v.status !== undefined || v.adminNote !== undefined, {
    message: "nothing to update",
  });

const STATUS_RANK = sql`CASE ${feedback.status}
  WHEN 'new' THEN 0 WHEN 'planned' THEN 1 WHEN 'done' THEN 2 ELSE 3 END`;

/** Sort key for "by user": what the list shows as the sender, case-folded. */
const USER_SORT_KEY = sql`lower(coalesce(nullif(btrim(${users.displayName}), ''), ${users.email}, ''))`;

// Same tie break as loadFeedbackThreads. Consult the last public message only:
// a private note must neither reorder a thread nor count as a reply.
const LAST_REPLY = sql`from ${playerMessages}
  where ${playerMessages.feedbackId} = ${feedback.id}
  order by ${playerMessages.createdAt} desc, ${playerMessages.id} desc limit 1`;
const NEEDS_REPLY = sql`coalesce((select not ${playerMessages.fromAdmin} ${LAST_REPLY}), ${feedback.status} = 'new')`;

function orderFor(sort: FeedbackSort): SQL[] {
  switch (sort) {
    case "activity":
      return [
        desc(
          sql`coalesce((select ${playerMessages.createdAt} ${LAST_REPLY}), ${feedback.createdAt})`,
        ),
        desc(feedback.id),
      ];
    case "oldest":
      return [asc(feedback.createdAt), asc(feedback.id)];
    case "status":
      return [asc(STATUS_RANK), desc(feedback.createdAt), desc(feedback.id)];
    case "user":
      return [asc(USER_SORT_KEY), desc(feedback.createdAt), desc(feedback.id)];
    default:
      return [desc(feedback.createdAt), desc(feedback.id)];
  }
}

/** Only what the admin list shows; the game join carries the title alone. */
const itemColumns = {
  id: feedback.id,
  body: feedback.body,
  status: feedback.status,
  adminNote: feedback.adminNote,
  createdAt: feedback.createdAt,
  updatedAt: feedback.updatedAt,
  userId: feedback.userId,
  userDisplayName: users.displayName,
  userEmail: users.email,
  screen: feedback.screen,
  gameId: feedback.gameId,
  gameTitle: games.title,
  periodKey: feedback.periodKey,
  imageKeys: feedback.imageKeys,
  client: feedback.client,
  platform: feedback.platform,
  appVersion: feedback.appVersion,
  commitSha: feedback.commitSha,
  updateId: feedback.updateId,
};

type ItemRow = {
  [K in keyof typeof itemColumns]: (typeof itemColumns)[K]["_"]["data"] | null;
};

function isFeedbackStatus(value: string): value is FeedbackStatus {
  return (FEEDBACK_STATUSES as readonly string[]).includes(value);
}

/** Turns a stored image key into the URL this request's caller can load. */
export type ImageUrlFor = (key: string) => string;

function toItem(row: ItemRow, imageUrl: ImageUrlFor): AdminFeedbackItem {
  const status = row.status ?? "new";
  return {
    id: row.id ?? "",
    body: row.body ?? "",
    status: isFeedbackStatus(status) ? status : "new",
    adminNote: row.adminNote,
    createdAt: toIsoString(row.createdAt ?? new Date(0)),
    updatedAt: toIsoString(row.updatedAt ?? row.createdAt ?? new Date(0)),
    user: { id: row.userId ?? "", displayName: row.userDisplayName, email: row.userEmail },
    screen: row.screen,
    game: row.gameId && row.gameTitle ? { id: row.gameId, title: row.gameTitle } : null,
    periodKey: row.periodKey,
    client: row.client,
    platform: row.platform,
    appVersion: row.appVersion,
    commitSha: row.commitSha,
    updateId: row.updateId,
    images: (row.imageKeys ?? []).filter(isFeedbackImageKey).map(imageUrl),
  };
}

function selectItems(db: DbClient) {
  return db
    .select(itemColumns)
    .from(feedback)
    .innerJoin(users, eq(users.id, feedback.userId))
    .leftJoin(games, eq(games.id, feedback.gameId));
}

export async function listAdminFeedback(
  db: DbClient,
  query: z.infer<typeof adminFeedbackQuerySchema>,
  imageUrl: ImageUrlFor,
): Promise<AdminFeedbackListResponse> {
  const offset = query.offset ?? 0;
  const base = selectItems(db);
  const filtered = base.where(
    and(
      query.status ? eq(feedback.status, query.status) : undefined,
      query.needsReply ? NEEDS_REPLY : undefined,
    ),
  );
  // One extra row says whether another page exists.
  const rows = await filtered
    .orderBy(...orderFor(query.sort ?? "newest"))
    .limit(FEEDBACK_PAGE_SIZE + 1)
    .offset(offset);

  const countRows = await db
    .select({
      status: feedback.status,
      count: sql<number>`count(*)::int`,
      needsReply: sql<number>`count(*) filter (where ${NEEDS_REPLY})::int`,
    })
    .from(feedback)
    .groupBy(feedback.status);
  const counts: Record<FeedbackStatus, number> = { new: 0, planned: 0, done: 0, wont_do: 0 };
  for (const row of countRows) {
    if (isFeedbackStatus(row.status)) counts[row.status] = Number(row.count);
  }

  const items = rows.slice(0, FEEDBACK_PAGE_SIZE).map((row) => toItem(row, imageUrl));
  const ids = items.map((item) => item.id);
  const [builds, threads] = await Promise.all([
    loadBuildRefs(db, ids),
    loadFeedbackThreads(db, ids, imageUrl),
  ]);
  return {
    buildAvailable: (await getFeedbackBuildConfig()) !== null,
    items: items.map((item) => ({
      ...item,
      builds: builds.get(item.id) ?? [],
      messages: threads.get(item.id) ?? [],
    })),
    counts,
    needsReplyCount: countRows.reduce((sum, row) => sum + Number(row.needsReply), 0),
    nextOffset: rows.length > FEEDBACK_PAGE_SIZE ? offset + FEEDBACK_PAGE_SIZE : null,
  };
}

/** Apply a triage change; null when the row does not exist. */
export async function updateAdminFeedback(
  db: DbClient,
  id: string,
  patch: z.infer<typeof updateFeedbackSchema>,
  imageUrl: ImageUrlFor,
): Promise<AdminFeedbackItem | null> {
  const updated = await db
    .update(feedback)
    .set({
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.adminNote !== undefined ? { adminNote: patch.adminNote || null } : {}),
      inboxRevision: sql`inbox_revision+1`,
      updatedAt: new Date(),
    })
    .where(eq(feedback.id, id))
    .returning({ id: feedback.id });
  if (updated.length === 0) return null;
  return loadAdminFeedbackItem(db, id, imageUrl);
}

/** One row as the admin list shows it, with its builds and thread; null when gone. */
export async function loadAdminFeedbackItem(
  db: DbClient,
  id: string,
  imageUrl: ImageUrlFor,
): Promise<AdminFeedbackItem | null> {
  const [row] = await selectItems(db).where(eq(feedback.id, id)).limit(1);
  if (!row) return null;
  const [builds, threads] = await Promise.all([
    loadBuildRefs(db, [id]),
    loadFeedbackThreads(db, [id], imageUrl),
  ]);
  return {
    ...toItem(row, imageUrl),
    builds: builds.get(id) ?? [],
    messages: threads.get(id) ?? [],
  };
}
