// Validation + writers for the `user_flags` table — small durable per-user
// key/value state (announcement dismissals, feature-adoption markers). Route
// surface lives in routes/v1/users.ts; canonical key constants in
// `@workshop/shared/constants` (USER_FLAG_KEYS).

import { USER_FLAG_KEYS } from "@workshop/shared/constants";
import { mergePokeAlertsInviteFlag } from "@workshop/shared/userFlags";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { getDb } from "../db/client.js";
import { userFlags } from "../db/schema.js";

/**
 * Dot-namespaced, lowercase keys (`games.share-extension-score`). Bounded so a
 * client bug can't grow unbounded per-user rows of garbage keys.
 */
export const userFlagKeySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, "invalid flag key");

const USER_FLAG_VALUE_MAX_CHARS = 2048;

/**
 * Any JSON value, capped by serialized size. `undefined` is rejected (it isn't
 * JSON and jsonb can't store it); `null` is allowed.
 */
export const userFlagValueSchema = z.unknown().superRefine((value, ctx) => {
  if (value === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "value required" });
    return;
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    serialized = undefined;
  }
  if (serialized === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "value must be JSON-serializable" });
    return;
  }
  if (serialized.length > USER_FLAG_VALUE_MAX_CHARS) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "value too large" });
  }
});

type Db = ReturnType<typeof getDb>;

/**
 * Record first-ever share-extension score submission. Insert-only
 * (onConflictDoNothing) so `firstAt` is the *first* occurrence, not the latest
 * — this flag is the durable "user actually set up the share sheet" marker.
 */
export async function recordShareExtensionScore(db: Db, userId: string, at: Date): Promise<void> {
  await db
    .insert(userFlags)
    .values({
      userId,
      key: USER_FLAG_KEYS.shareExtensionScore,
      value: { firstAt: at.toISOString() },
      updatedAt: at,
    })
    .onConflictDoNothing();
}

/**
 * Write the inbox card's flag (`USER_FLAG_KEYS.pokeAlertsInvite`) and return
 * what is now stored. Every other flag is a plain replace; this one is written
 * twice by one card ("seen", then the answer) and by every device, so a write
 * that arrives late or from a stale device must not undo an answer or lower
 * the seen count (`mergePokeAlertsInviteFlag`). Holding the row makes that
 * true for two requests at once: the insert waits for a concurrent first
 * write, and the lock for a concurrent later one.
 */
export async function writePokeAlertsInviteFlag(
  db: Db,
  userId: string,
  incoming: unknown,
  now: Date,
): Promise<unknown> {
  const key = USER_FLAG_KEYS.pokeAlertsInvite;
  const row = and(eq(userFlags.userId, userId), eq(userFlags.key, key));
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(userFlags)
      .values({ userId, key, value: incoming, updatedAt: now })
      .onConflictDoNothing()
      .returning({ key: userFlags.key });
    if (inserted.length > 0) return incoming;
    const [stored] = await tx
      .select({ value: userFlags.value })
      .from(userFlags)
      .where(row)
      .for("update");
    const value = mergePokeAlertsInviteFlag(stored?.value, incoming);
    await tx.update(userFlags).set({ value, updatedAt: now }).where(row);
    return value;
  });
}
