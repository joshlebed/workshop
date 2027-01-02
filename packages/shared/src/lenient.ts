// How a response schema survives one bad value. Installed apps and the server
// update at different times, so a schema that fails outright on a new enum
// value or one broken row would blank a screen that used to work.
//
// - Require only what a row is useless without (its ids, its title).
// - `orElse` and `optional` replace any other bad value with a neutral one.
// - `rows` drops a bad row and keeps the rest.
//
// Each repair is counted, so `apiRequestParsed` can report that it happened.
// The count is all that leaves: never a value, which can be a player's text.
// Backend route tests hold the server to zero repairs (test/contract.ts).
//
// Imported by Metro. Keep runtime dependencies limited to Zod.

import { z } from "zod";

// Parsing is synchronous, so the parse in progress can own this counter.
let repairs = 0;

/** `fallback` when the value is missing or not what `schema` accepts. */
export function orElse<S extends z.ZodType>(schema: S, fallback: z.output<S>) {
  return schema.catch(() => {
    repairs += 1;
    return fallback as never;
  });
}

/** A field that may be absent; one that can't be read counts as absent. */
export function optional<S extends z.ZodType>(schema: S) {
  return orElse(schema.optional(), undefined as z.output<z.ZodOptional<S>>);
}

/**
 * A list that keeps the rows it can read. With `failWhenNoneRead`, a list
 * that has rows but no readable one fails the parse: the screen then says it
 * couldn't load, instead of claiming there is nothing to show.
 */
export function rows<S extends z.ZodType>(item: S, options: { failWhenNoneRead?: boolean } = {}) {
  return z.array(z.unknown()).transform((list, ctx) => {
    const kept: z.output<S>[] = [];
    for (const [index, row] of list.entries()) {
      const parsed = item.safeParse(row);
      if (parsed.success) {
        kept.push(parsed.data);
        continue;
      }
      repairs += 1;
      if (options.failWhenNoneRead && kept.length === 0 && index === list.length - 1) {
        for (const issue of parsed.error.issues) {
          ctx.addIssue({ code: "custom", message: "unreadable row", path: [index, ...issue.path] });
        }
      }
    }
    return kept;
  });
}

/** `safeParse`, plus how many values the schema had to replace or drop. */
export function parseLeniently<S extends z.ZodType>(
  schema: S,
  value: unknown,
): { result: z.ZodSafeParseResult<z.output<S>>; repairs: number } {
  repairs = 0;
  const result = schema.safeParse(value);
  return { result, repairs };
}
