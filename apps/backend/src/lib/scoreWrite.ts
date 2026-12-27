// Legacy, code parsing and teach mode replace the entire reading on each post.
// Otherwise a teach pick could train the parser on a later, unrelated re-post.
// Only an omitted note survives a re-post. The first-use markers and membership
// are insert-only so a retry cannot duplicate their side effects.
//
// A post may name the revision it replaces (`expectedUpdatedAt`, see
// `writeScoreIfCurrent`): the write then lands only while the row is still
// that revision, so a stale retry cannot undo a newer edit. Without one the
// post is the unconditional upsert old binaries rely on.

import { randomUUID } from "node:crypto";
import type { GameScoreEntrySource } from "@workshop/shared/constants";
import type { ScorePick } from "@workshop/shared/scoreCandidates";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { type DbGameScore, gameScores, scoreInvites, users } from "../db/schema.js";
import { toIsoString } from "./dates.js";
import type { ParseStatus } from "./gameCode/scoring.js";
import type { PostedScoreColumns } from "./gameCodeService.js";
import { logger } from "./logger.js";
import { recordScoreMilestones } from "./milestones.js";
import { isUniqueViolation } from "./pgErrors.js";
import { requestOriginColumns } from "./requestContext.js";
import { connected } from "./scoreComments.js";
import type { DbClient } from "./sql.js";
import { type StoredPick, storedPickOf } from "./teach/types.js";
import { recordShareExtensionScore } from "./userFlags.js";
import { addToMyGames } from "./userGames.js";

/** What a post made of its text: every column that says what the score is. */
export type ScoreReading = {
  scoreValue: number | null;
  /** NULL = the legacy parser wrote it (code parsing off, shadow, or its sandbox fallback). */
  parseStatus: ParseStatus | null;
  scoreSummary: string | null;
  codeVersion: number | null;
} & (
  | {
      /** `parsed` when stored code read it; NULL on a legacy-shaped row. */
      scoreSource: "parsed" | null;
      pick: null;
      pickIsExample: false;
      pickAdjusted: false;
    }
  | {
      scoreSource: "picked";
      pick: StoredPick;
      /** The text names the game: the pick is a confirmed training example. */
      pickIsExample: boolean;
      /** The parser reads the text and gets something else (`isAdjusted`). */
      pickAdjusted: boolean;
    }
);

/** A reading with no pick, from `resolvePostedScore` or the sandbox's own result. */
export function unpickedReading(posted: PostedScoreColumns): ScoreReading {
  return {
    scoreValue: posted.scoreValue,
    parseStatus: posted.parseStatus,
    scoreSummary: posted.scoreSummary,
    codeVersion: posted.codeVersion,
    scoreSource: posted.scoreSource,
    pick: null,
    pickIsExample: false,
    pickAdjusted: false,
  };
}

/** Absent in the request keeps the stored note; `null` (or blank, once validated) clears it. */
export type ScoreNoteChange =
  { kind: "keep" } | { kind: "set"; note: string | null; noteSpoiler?: boolean };

export interface ScorePost {
  userId: string;
  gameId: string;
  periodKey: string;
  scoreRaw: string;
  reading: ScoreReading;
  /** The surface this post came from; NULL for an older client. Latest post wins. */
  entrySource: GameScoreEntrySource | null;
  note: ScoreNoteChange;
  shareNote?: boolean | undefined;
  inviteeIds?: string[] | undefined;
}

/** The columns a post sets, insert and update alike. */
function scorePostColumns(post: ScorePost, now: Date) {
  const { reading } = post;
  return {
    scoreRaw: post.scoreRaw,
    scoreValue: reading.scoreValue === null ? null : String(reading.scoreValue),
    parseStatus: reading.parseStatus,
    scoreSummary: reading.scoreSummary,
    codeVersion: reading.codeVersion,
    scoreSource: reading.scoreSource,
    pick: reading.pick,
    pickIsExample: reading.pickIsExample,
    pickAdjusted: reading.pickAdjusted,
    entrySource: post.entrySource,
    ...(post.note.kind === "set"
      ? { note: post.note.note, noteSpoiler: !!post.note.noteSpoiler }
      : {}),
    ...requestOriginColumns(),
    updatedAt: now,
  };
}

/**
 * The revision a conditional post may replace: the row's `updated_at` as the
 * API returned it, or no row at all. Compared at millisecond precision, the
 * precision of every `updatedAt` a client has seen (`toIsoString`).
 */
type ExpectedScore = { updatedAt: string } | { absent: true };
export type ScoreGuard = ExpectedScore | { replay: DbGameScore };

/** The row is no longer the revision the post was based on. `current` is what is there now. */
export class ScoreConflictError extends Error {
  constructor(readonly current: DbGameScore | null) {
    super("score changed since the client read it");
    this.name = "ScoreConflictError";
  }
}

/** The 409's message, shown to the player as is: final, not something to retry. */
export function scoreConflictMessage(gameTitle: string): string {
  return `Your ${gameTitle} score changed somewhere else, so this one wasn't saved. Check it and post again.`;
}

function guardHolds(row: DbGameScore | null, guard: ExpectedScore): boolean {
  if ("absent" in guard) return row === null;
  return row !== null && toIsoString(row.updatedAt) === guard.updatedAt;
}

function scoreKey(key: Pick<ScorePost, "userId" | "gameId" | "periodKey">) {
  return and(
    eq(gameScores.gameId, key.gameId),
    eq(gameScores.userId, key.userId),
    eq(gameScores.periodKey, key.periodKey),
  );
}

export async function scoreInvitationRows(
  db: DbClient,
  { userId, gameId, periodKey }: Pick<ScorePost, "userId" | "gameId" | "periodKey">,
  playGroup: string,
  inviteeIds: string[],
) {
  const recipients = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        inArray(users.id, inviteeIds),
        sql`${users.id} <> ${userId}::uuid`,
        connected(sql`${userId}::uuid`, sql`${users.id}`),
        sql`NOT EXISTS (SELECT 1 FROM game_score_players s
        WHERE s.game_id=${gameId}::uuid AND s.period_key=${periodKey} AND s.user_id=${users.id})`,
      ),
    );
  return recipients.map(({ id }) => ({
    gameId,
    periodKey,
    playGroup,
    senderId: userId,
    recipientId: id,
    ...requestOriginColumns(),
  }));
}

/** Conditional updates must never reinsert a score cleared during parsing. */
export async function persistScore(
  post: ScorePost,
  db: DbClient = getDb(),
  guard?: ExpectedScore,
): Promise<DbGameScore> {
  const { inviteeIds } = post;
  if (!inviteeIds?.length) return writeRow(post, db, guard, null);

  // Publish the sender's score and their invitations in one commit. No
  // recipient score or public byline exists until that person accepts.
  return db.transaction(async (tx) => {
    const playGroup = randomUUID();
    const invitations = await scoreInvitationRows(tx, post, playGroup, inviteeIds);
    // Friends can post or disconnect while the draft is open. Still publish the score.
    const row = await writeRow(post, tx, guard, invitations.length ? playGroup : null);
    if (row.playGroup === playGroup) await tx.insert(scoreInvites).values(invitations);
    return row;
  });
}

async function writeRow(
  post: ScorePost,
  db: DbClient,
  guard: ExpectedScore | undefined,
  playGroup: string | null,
): Promise<DbGameScore> {
  const columns = { ...scorePostColumns(post, new Date()), playGroup };
  // The API exposes milliseconds. Guarantee a distinct revision even for
  // two writes within one tick or a Lambda clock behind the previous writer.
  const changes = {
    ...columns,
    // Reposting retires pending invitations but keeps accepted players.
    // Sending more invitations uses a separate, revision-checked operation.
    playGroup: null,
    updatedAt: sql`greatest(${columns.updatedAt.toISOString()}::timestamptz,
      date_trunc('milliseconds', ${gameScores.updatedAt}) + interval '1 millisecond')`,
  };
  if (guard && "updatedAt" in guard) {
    const [updated] = await db
      .update(gameScores)
      .set(changes)
      .where(
        and(
          scoreKey(post),
          sql`date_trunc('milliseconds', ${gameScores.updatedAt}) = ${guard.updatedAt}::timestamptz`,
        ),
      )
      .returning();
    if (!updated) throw new ScoreConflictError(null);
    return updated;
  }
  const insert = db.insert(gameScores).values({
    gameId: post.gameId,
    userId: post.userId,
    periodKey: post.periodKey,
    ...columns,
    // Older clients promised to show the note only to direct friends.
    noteFriendsOnly: !!playGroup && !post.shareNote,
  });
  const target = [gameScores.gameId, gameScores.userId, gameScores.periodKey];
  const [row] = await (guard
    ? insert.onConflictDoNothing({ target })
    : insert.onConflictDoUpdate({ target, set: changes })
  )
    .returning()
    .catch((error: unknown) => {
      // The owner trigger lost a race with an accepted invitation.
      if (isUniqueViolation(error, "game_score_players_pk")) throw new ScoreConflictError(null);
      throw error;
    });
  if (!row && guard) throw new ScoreConflictError(null);
  if (!row) throw new Error("score upsert returned no row");
  return row;
}

/** What a post asks for, to recognise its own earlier landing. */
interface ScoreIntent {
  scoreRaw: string;
  note: ScoreNoteChange;
  pick?: ScorePick | undefined;
}

/** The row already holds exactly what this post would write (the reading aside). */
function rowMatchesIntent(row: DbGameScore, intent: ScoreIntent): boolean {
  if (row.scoreRaw !== intent.scoreRaw) return false;
  if (
    intent.note.kind === "set" &&
    ((row.note ?? null) !== intent.note.note || !!row.noteSpoiler !== !!intent.note.noteSpoiler)
  )
    return false;
  if (!intent.pick) return row.scoreSource !== "picked";
  const stored = row.scoreSource === "picked" ? storedPickOf(row.pick) : null;
  if (intent.pick.kind === "no_result") return stored?.kind === "no_result";
  return stored?.kind === "feature" && stored.feature?.id === intent.pick.featureId;
}

async function loadScoreRow(
  key: { userId: string; gameId: string; periodKey: string },
  db: DbClient,
): Promise<DbGameScore | null> {
  const [row] = await db.select().from(gameScores).where(scoreKey(key)).limit(1);
  return row ?? null;
}

/** Check before parsing, then enforce the same revision in SQL. A
 * duplicate after a lost response may finish missing side effects without
 * rewriting the stored score or changing its revision. */
export async function writeScoreIfCurrent<T>(
  input: {
    userId: string;
    gameId: string;
    periodKey: string;
    expectedUpdatedAt: string | null | undefined;
    intent: ScoreIntent;
  },
  write: (guard: ScoreGuard | undefined) => Promise<T>,
  db: DbClient = getDb(),
): Promise<T> {
  if (input.expectedUpdatedAt === undefined) return write(undefined);
  const guard: ExpectedScore =
    input.expectedUpdatedAt === null
      ? { absent: true }
      : { updatedAt: toIsoString(input.expectedUpdatedAt) };
  let current = await loadScoreRow(input, db);
  if (guardHolds(current, guard)) {
    try {
      return await write(guard);
    } catch (error) {
      if (!(error instanceof ScoreConflictError)) throw error;
      // A competing post or clear landed between the read and the SQL write.
      current = await loadScoreRow(input, db);
    }
  }
  const replay = current && rowMatchesIntent(current, input.intent);
  logger.info("score_precondition", {
    outcome: replay ? "replay" : "conflict",
    ...requestOriginColumns(),
  });
  if (!current || !replay) throw new ScoreConflictError(current);
  return write({ replay: current });
}

/**
 * What every stored post does next, in order: the durable first share-sheet
 * marker (iOS cannot tell us who enabled the share panel, so the first score
 * that came through it is the signal), the first-score milestones, and the
 * game in My Games (spec §3.5: posting adds it). All three are insert-only.
 * `membership.created` is true only for the post that put the game in My Games.
 */
export async function afterScorePosted(input: {
  row: Pick<DbGameScore, "userId" | "gameId" | "updatedAt">;
  entrySource: GameScoreEntrySource | "crosspost" | null;
}): Promise<{ membership: Awaited<ReturnType<typeof addToMyGames>> }> {
  const { row, entrySource } = input;
  // Never inside a transaction: the milestone ping looks names up on `getDb()`.
  const db = getDb();
  try {
    if (entrySource === "share_extension") {
      await recordShareExtensionScore(db, row.userId, row.updatedAt);
    }
    await recordScoreMilestones(row.userId, row.gameId, entrySource, db);
    const membership = await addToMyGames(row.userId, row.gameId, db);
    return { membership };
  } catch (error) {
    logger.info("score_followup_failed", requestOriginColumns());
    throw error;
  }
}
