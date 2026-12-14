// Legacy, code parsing and teach mode replace the entire reading on each post.
// Otherwise a teach pick could train the parser on a later, unrelated re-post.
// Only an omitted note survives a re-post. The first-use markers and membership
// are insert-only so a retry cannot duplicate their side effects.

import type { GameScoreEntrySource } from "@workshop/shared/constants";
import { getDb } from "../db/client.js";
import { type DbGameScore, gameScores } from "../db/schema.js";
import type { ParseStatus } from "./gameCode/scoring.js";
import type { PostedScoreColumns } from "./gameCodeService.js";
import { recordScoreMilestones } from "./milestones.js";
import { requestOriginColumns } from "./requestContext.js";
import type { DbClient } from "./sql.js";
import type { StoredPick } from "./teach/types.js";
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
export type ScoreNoteChange = { kind: "keep" } | { kind: "set"; note: string | null };

export interface ScorePost {
  userId: string;
  gameId: string;
  periodKey: string;
  scoreRaw: string;
  reading: ScoreReading;
  /** The surface this post came from; NULL for an older client. Latest post wins. */
  entrySource: GameScoreEntrySource | null;
  note: ScoreNoteChange;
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
    ...(post.note.kind === "set" ? { note: post.note.note } : {}),
    ...requestOriginColumns(),
    updatedAt: now,
  };
}

/** Upsert the caller's row for that game and day. */
export async function persistScore(post: ScorePost, db: DbClient = getDb()): Promise<DbGameScore> {
  const columns = scorePostColumns(post, new Date());
  const [row] = await db
    .insert(gameScores)
    .values({ gameId: post.gameId, userId: post.userId, periodKey: post.periodKey, ...columns })
    .onConflictDoUpdate({
      target: [gameScores.gameId, gameScores.userId, gameScores.periodKey],
      set: columns,
    })
    .returning();
  if (!row) throw new Error("score upsert returned no row");
  return row;
}

/**
 * What every stored post does next, in order: the durable first share-sheet
 * marker (iOS cannot tell us who enabled the share panel, so the first score
 * that came through it is the signal), the first-score milestones, and the
 * game in My Games (spec §3.5: posting adds it). All three are insert-only.
 * `membership.created` is true only for the post that put the game in My Games.
 */
export async function afterScorePosted(input: {
  row: DbGameScore;
  entrySource: GameScoreEntrySource | null;
}): Promise<{ membership: Awaited<ReturnType<typeof addToMyGames>> }> {
  const { row, entrySource } = input;
  // Never inside a transaction: the milestone ping looks names up on `getDb()`.
  const db = getDb();
  if (entrySource === "share_extension") {
    await recordShareExtensionScore(db, row.userId, row.updatedAt);
  }
  await recordScoreMilestones(row.userId, row.gameId, entrySource, db);
  const membership = await addToMyGames(row.userId, row.gameId, db);
  return { membership };
}
