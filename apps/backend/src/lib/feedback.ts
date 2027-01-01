// In-app feedback: what a signed-in person writes in HighScore's Feedback
// sheet, and one row as the admin sees it. This module owns the validation,
// the write and that read; `routes/v1/feedback.ts` only gates and calls in.
// The admin's queue and triage actions are in `lib/feedbackDesk.ts`.
//
// The text is private to the operator, so it is not run through the content
// filter. The context fields (`screen`, `gameId`, `periodKey`, `commitSha`,
// `updateId`) are best effort: a missing, malformed or stale one is stored as NULL and never
// refuses the feedback.

import type { AdminFeedbackItem, FeedbackStatus } from "@workshop/shared/feedback";
import { FEEDBACK_MAX_LENGTH, FEEDBACK_STATUSES } from "@workshop/shared/feedback";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { feedback, games, users } from "../db/schema.js";
import { toIsoString } from "./dates.js";
import { loadBuildRefs } from "./feedbackBuild.js";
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

// --- Admin read -------------------------------------------------------------

/** Only what the admin sees; the game join carries the title alone. */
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

/** One row as the admin sees it, with its builds and thread; null when gone. */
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
