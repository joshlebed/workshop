import { z } from "zod";

export const SCORE_COMMENT_LIMIT = 280;

export const scoreCommentSchema = z.object({
  id: z.string().uuid(),
  authorId: z.string().uuid(),
  displayName: z.string().nullable(),
  avatarVersion: z.string().nullable(),
  body: z.string(),
  spoiler: z.boolean().optional(),
  createdAt: z.string().datetime(),
});
export type ScoreComment = z.infer<typeof scoreCommentSchema>;

export const commentCursorSchema = z.object({ at: z.string().datetime(), id: z.string().uuid() });
export const scoreCommentsPageSchema = z.object({
  comments: z.array(scoreCommentSchema),
  /** Visible count on the first page. */
  total: z.number().int().nonnegative().optional(),
  older: commentCursorSchema.nullable(),
});
export type ScoreCommentsPage = z.infer<typeof scoreCommentsPageSchema>;
