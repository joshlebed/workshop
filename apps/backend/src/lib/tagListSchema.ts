import { z } from "zod";

/**
 * The one normalization for tags, on items and in saved views: trim, lowercase,
 * collapse whitespace, 1–40 chars, then dedupe and sort. A view's stored tags
 * are compared directly with item tags, so both routes must use this schema.
 */
export const tagListSchema = z
  .array(
    z
      .string()
      .transform((s) => s.trim().toLowerCase().replace(/\s+/g, " "))
      .pipe(z.string().min(1, "tag required").max(40, "tag too long")),
  )
  .max(20, "too many tags")
  .transform((tags) => [...new Set(tags)].sort());
