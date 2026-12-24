import { createHash } from "node:crypto";
import type {
  DeletePushTokenRequest,
  NotificationPrefsResponse,
  PokesNoticeResponse,
  PushTokenMutationResponse,
  RegisterPushTokenRequest,
  UpdateNotificationPrefsRequest,
  UpdateNotificationPrefsResponse,
} from "@workshop/shared";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { notificationPrefs, pushTokens } from "../../db/schema.js";
import { reminderTimezoneForUser, suggestPlayReminderHour } from "../../jobs/playReminders.js";
import { getConfig } from "../../lib/config.js";
import { recordMilestones } from "../../lib/milestones.js";
import { pokesNoticeDue } from "../../lib/pokesNotice.js";
import { refreshReminderSlotsQuietly } from "../../lib/reminderSlots.js";
import { parseJsonBody } from "../../lib/request.js";
import { err, ok } from "../../lib/response.js";
import { requireAuth } from "../../middleware/auth.js";

const expoPushTokenSchema = z
  .string()
  .trim()
  .max(255, "push token too long")
  .regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/, "invalid Expo push token");

function storedPushToken(expoPushToken: string): string {
  if (!getConfig().isLocal) return expoPushToken;
  return `sandbox:${createHash("sha256").update(expoPushToken, "utf8").digest("hex")}`;
}

const ianaTimezoneSchema = z
  .string()
  .trim()
  .min(1, "timezone required")
  .max(100, "timezone too long")
  .refine((timezone) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
      return true;
    } catch {
      return false;
    }
  }, "invalid IANA timezone");

const registerPushTokenSchema = z.object({
  expoPushToken: expoPushTokenSchema,
  platform: z.enum(["ios", "android"]),
  timezone: ianaTimezoneSchema,
});

const deletePushTokenSchema = z.object({ expoPushToken: expoPushTokenSchema });

const reminderPrefsSchema = z
  .object({
    playReminderEnabled: z.boolean(),
    playReminderHour: z.number().int().min(0).max(23).nullable(),
    pokesEnabled: z.boolean().optional(),
  })
  .refine((prefs) => !prefs.playReminderEnabled || prefs.playReminderHour !== null, {
    message: "play reminder hour required when enabled",
    path: ["playReminderHour"],
  });

/** The reminder pair (today's body, old clients) or `pokesEnabled` alone. */
const updateNotificationPrefsSchema = z.union([
  reminderPrefsSchema,
  z.object({ pokesEnabled: z.boolean() }).strict(),
]);

const prefsColumns = {
  playReminderEnabled: notificationPrefs.playReminderEnabled,
  playReminderHour: notificationPrefs.playReminderHour,
  pokesEnabled: notificationPrefs.pokesEnabled,
};

export const meRoutes = new Hono();

// Daily-play reminders are part of the Games surface: same 404 flag gate as
// `/v1/games`, `/v1/game-share`, and `/v1/friends`.
meRoutes.use("*", async (c, next) => {
  const config = getConfig();
  if (!config.isLocal && !config.gamesEnabled) {
    return err(c, "NOT_FOUND", "not found");
  }
  await next();
});
meRoutes.use("*", requireAuth);

meRoutes.post("/push-token", async (c) => {
  const parsed = await parseJsonBody(c, registerPushTokenSchema);
  if (!parsed.ok) return parsed.response;
  const request: RegisterPushTokenRequest = parsed.data;
  const userId = c.get("userId");
  const now = new Date();
  const db = getDb();

  await db
    .insert(pushTokens)
    .values({
      userId,
      expoPushToken: storedPushToken(request.expoPushToken),
      platform: request.platform,
      timezone: request.timezone,
      createdAt: now,
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: pushTokens.expoPushToken,
      set: {
        userId,
        platform: request.platform,
        timezone: request.timezone,
        lastSeenAt: now,
      },
    });
  // A new device can change the account's timezone, and so which hour its
  // reminder falls in.
  await refreshReminderSlotsQuietly(db);
  // A posted token means the OS granted push on some device.
  await recordMilestones(userId, ["push_granted"], db);

  const response: PushTokenMutationResponse = { ok: true };
  return ok(c, response);
});

meRoutes.delete("/push-token", async (c) => {
  const parsed = await parseJsonBody(c, deletePushTokenSchema);
  if (!parsed.ok) return parsed.response;
  const request: DeletePushTokenRequest = parsed.data;
  const userId = c.get("userId");
  const db = getDb();

  await db
    .delete(pushTokens)
    .where(
      and(
        eq(pushTokens.userId, userId),
        eq(pushTokens.expoPushToken, storedPushToken(request.expoPushToken)),
      ),
    );
  await refreshReminderSlotsQuietly(db);
  const response: PushTokenMutationResponse = { ok: true };
  return ok(c, response);
});

meRoutes.get("/notification-prefs", async (c) => {
  const userId = c.get("userId");
  const db = getDb();
  const [[prefs], timezone] = await Promise.all([
    db
      .select(prefsColumns)
      .from(notificationPrefs)
      .where(eq(notificationPrefs.userId, userId))
      .limit(1),
    reminderTimezoneForUser(userId, db),
  ]);
  const suggestedHour = await suggestPlayReminderHour(userId, timezone, db);
  const response: NotificationPrefsResponse = {
    playReminderEnabled: prefs?.playReminderEnabled ?? false,
    playReminderHour: prefs?.playReminderHour ?? null,
    pokesEnabled: prefs?.pokesEnabled ?? true,
    suggestedHour,
  };
  return ok(c, response);
});

meRoutes.put("/notification-prefs", async (c) => {
  const parsed = await parseJsonBody(c, updateNotificationPrefsSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  // Absent = unchanged: only the fields the body carries are written.
  const request: UpdateNotificationPrefsRequest =
    "playReminderEnabled" in body
      ? {
          playReminderEnabled: body.playReminderEnabled,
          playReminderHour: body.playReminderHour,
          ...(body.pokesEnabled === undefined ? {} : { pokesEnabled: body.pokesEnabled }),
        }
      : { pokesEnabled: body.pokesEnabled };
  const userId = c.get("userId");
  const db = getDb();
  const [prefs] = await db
    .insert(notificationPrefs)
    .values({ userId, ...request })
    .onConflictDoUpdate({
      target: notificationPrefs.userId,
      set: request,
    })
    .returning(prefsColumns);
  if (!prefs) return err(c, "NOT_FOUND", "user not found");
  // Only the reminder fields change who is due a reminder.
  const remindersChanged = "playReminderEnabled" in request;
  if (remindersChanged) await refreshReminderSlotsQuietly(db);
  if (remindersChanged && prefs.playReminderEnabled) {
    await recordMilestones(userId, ["reminders_enabled"], db);
  }

  const response: UpdateNotificationPrefsResponse = prefs;
  return ok(c, response);
});

// The one-time "pokes no longer need notifications" notice on HighScore's
// Games home. The app asks only when this device has notifications off, so the
// token lookup behind it stays off every other request. An impersonating admin
// is never shown a player's notice (and could not dismiss it for them).
meRoutes.get("/pokes-notice", async (c) => {
  const show = c.get("impersonatorUserId") ? false : await pokesNoticeDue(getDb(), c.get("userId"));
  const response: PokesNoticeResponse = { show };
  return ok(c, response);
});
