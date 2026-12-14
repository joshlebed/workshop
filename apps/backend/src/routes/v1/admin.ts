import { ADMIN_ANALYTICS_RANGES, WORKSHOP_CLIENTS } from "@workshop/shared/constants";
import { FEEDBACK_BUILD_ERROR_CODES } from "@workshop/shared/feedback";
import { deskActionSchema, reportIds } from "@workshop/shared/feedbackDesk";
import { and, eq, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { feedback, users } from "../../db/schema.js";
import { isAdminUser } from "../../lib/admin.js";
import { buildAdminAnalytics } from "../../lib/adminAnalytics.js";
import { buildAdminGraph } from "../../lib/adminGraph.js";
import {
  buildAdminPlayTime,
  buildAdminPlayTimeDay,
  isValidTimeZone,
  PLAY_TIME_RANGES,
} from "../../lib/adminPlayTime.js";
import {
  adminPushRecipientsQuerySchema,
  adminPushSendSchema,
  listAdminPushRecipients,
  sendAdminPush,
} from "../../lib/adminPush.js";
import {
  createAlbumListSchema,
  createListFromAlbumLibrary,
  readAlbumLibrary,
} from "../../lib/albumLibrary.js";
import {
  clientReleaseQuerySchema,
  readClientRelease,
  updateClientReleaseSchema,
  writeClientRelease,
} from "../../lib/clientReleases.js";
import {
  containsObjectionableContent,
  OBJECTIONABLE_CONTENT_MESSAGE,
} from "../../lib/contentFilter.js";
import {
  adminFeedbackQuerySchema,
  listAdminFeedback,
  loadAdminFeedbackItem,
  updateAdminFeedback,
  updateFeedbackSchema,
} from "../../lib/feedback.js";
import {
  feedbackBuildPreviewSchema,
  feedbackBuildStartSchema,
  previewFeedbackBuild,
  startFeedbackBuild,
} from "../../lib/feedbackBuild.js";
import {
  DeskConflict,
  deskQuery,
  getDeskThread,
  getTaskSelection,
  listInbox,
  listTaskGroups,
  listTopics,
  performDeskAction,
} from "../../lib/feedbackDesk.js";
import { imageUrlMaker } from "../../lib/images.js";
import { logger } from "../../lib/logger.js";
import { notifyFeedbackBuild } from "../../lib/opsNotifications.js";
import {
  adminFeedbackReplySchema,
  adminMessageUsersQuerySchema,
  adminSendMessageSchema,
  feedbackSender,
  listAdminConversations,
  loadAdminConversation,
  searchMessageUsers,
  sendTeamMessage,
} from "../../lib/playerMessages.js";
import { parseJsonBody } from "../../lib/request.js";
import { getRequestClientContext } from "../../lib/requestContext.js";
import { err, ok } from "../../lib/response.js";
import { requireAuth } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rate-limit.js";

export const adminRoutes = new Hono();
adminRoutes.use("*", requireAuth);

/**
 * Gate on the *real* admin identity: an admin impersonating someone still
 * passes, a non-admin never does. Returns the error response, or null to proceed.
 */
async function requireRealAdmin(c: Context) {
  return (await realAdmin(c)).denied;
}

async function realAdmin(c: Context) {
  const adminUserId = c.get("impersonatorUserId") ?? c.get("userId");
  const [admin] = await getDb().select().from(users).where(eq(users.id, adminUserId)).limit(1);
  if (!admin) {
    return { denied: err(c, "UNAUTHORIZED", "invalid or expired session"), adminUserId };
  }
  if (!isAdminUser(admin)) {
    return { denied: err(c, "FORBIDDEN", "admin access required"), adminUserId };
  }
  return { denied: null, adminUserId };
}

adminRoutes.get("/feedback-desk", async (c) => {
  const { denied, adminUserId } = await realAdmin(c);
  if (denied) return denied;
  c.header("Cache-Control", "no-store");
  const result = deskQuery.safeParse(c.req.query());
  if (!result.success) return err(c, "VALIDATION", "Invalid queue filters.");
  const query = result.data;
  if (query.after && !z.string().uuid().safeParse(query.after.split(":").at(-1)).success)
    return err(c, "VALIDATION", "Invalid cursor.");
  return ok(c, await listInbox(getDb(), query, adminUserId));
});
adminRoutes.get("/feedback-desk/topics", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  c.header("Cache-Control", "no-store");
  return ok(c, await listTopics(getDb()));
});
adminRoutes.get("/feedback-desk/tasks", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  c.header("Cache-Control", "no-store");
  const result = deskQuery.shape.q.safeParse(c.req.query("q"));
  if (!result.success) return err(c, "VALIDATION", "Invalid task search.");
  return ok(c, await listTaskGroups(getDb(), result.data));
});
adminRoutes.get("/feedback-desk/selection", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  c.header("Cache-Control", "no-store");
  const ids = reportIds.safeParse(c.req.query("ids")?.split(","));
  if (!ids.success) return err(c, "VALIDATION", "Invalid selection.");
  const selection = await getTaskSelection(getDb(), ids.data, imageUrlMaker(c));
  return selection ? ok(c, selection) : err(c, "NOT_FOUND", "A selected thread no longer exists.");
});
adminRoutes.get("/feedback-desk/thread/:id", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  c.header("Cache-Control", "no-store");
  const { id } = c.req.param();
  if (!z.string().uuid().safeParse(id).success) return err(c, "NOT_FOUND", "Not found.");
  const data = await getDeskThread(getDb(), id, imageUrlMaker(c));
  return data ? ok(c, data) : err(c, "NOT_FOUND", "This item no longer exists.");
});
adminRoutes.post("/feedback-desk", async (c) => {
  const { denied, adminUserId } = await realAdmin(c);
  if (denied) return denied;
  const parsed = await parseJsonBody(c, deskActionSchema);
  if (!parsed.ok) return parsed.response;
  c.header("Cache-Control", "no-store");
  if ("body" in parsed.data && containsObjectionableContent(parsed.data.body)) {
    return err(c, "VALIDATION", OBJECTIONABLE_CONTENT_MESSAGE, { code: "OBJECTIONABLE_CONTENT" });
  }
  try {
    const updated = await performDeskAction(getDb(), parsed.data, adminUserId);
    logger.info("admin feedback updated", { adminUserId, kind: parsed.data.kind, id: updated.id });
    return ok(c, updated);
  } catch (error) {
    if (error instanceof DeskConflict) return err(c, "CONFLICT", error.message);
    throw error;
  }
});

const analyticsQuerySchema = z.object({
  client: z.enum(WORKSHOP_CLIENTS).optional(),
  range: z.coerce
    .number()
    .refine((n): n is (typeof ADMIN_ANALYTICS_RANGES)[number] =>
      (ADMIN_ANALYTICS_RANGES as readonly number[]).includes(n),
    )
    .optional(),
});

/**
 * Album lab (experiment): the caller's saved Spotify albums with the tags the
 * lab clusters by. Real-admin gate like the rest of this file; the library
 * returned is the session subject's, so it is empty while impersonating.
 */
adminRoutes.get("/album-library", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  return ok(c, { albums: await readAlbumLibrary(c.get("userId")) });
});

/** Album lab: save picked library albums as a Workshop album list. */
adminRoutes.post("/album-library/lists", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  const parsed = await parseJsonBody(c, createAlbumListSchema);
  if (!parsed.ok) return parsed.response;
  const created = await createListFromAlbumLibrary(c.get("userId"), parsed.data);
  if (!created) return err(c, "VALIDATION", "none of those albums are in your library");
  return ok(c, created, 201);
});

/**
 * Per-app usage dashboard numbers. Admin-only — gated on the *real* admin
 * identity, so an admin impersonating someone still sees it and a non-admin
 * never does. `client` defaults to the calling app (`X-Workshop-Client`).
 */
adminRoutes.get("/analytics", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;

  const parsed = analyticsQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return err(c, "VALIDATION", "invalid query", parsed.error.flatten());

  const client = parsed.data.client ?? getRequestClientContext()?.client ?? "workshop";
  const range = parsed.data.range ?? 30;
  return ok(c, await buildAdminAnalytics(client, range));
});

/**
 * The HighScore friend graph (every user + every friendship edge, with per-user
 * activity stats) for the admin "users web" dashboards. Admin-only, same gate
 * as `/analytics`.
 */
adminRoutes.get("/graph", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  return ok(c, await buildAdminGraph());
});

const playTimeQuerySchema = z.object({
  range: z.coerce
    .number()
    .refine((n) => (PLAY_TIME_RANGES as readonly number[]).includes(n))
    .optional(),
});

const playTimeDayQuerySchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tz: z.string().max(64).refine(isValidTimeZone).optional(),
});

/**
 * Estimated daily play time per HighScore player, inferred from score-post
 * timestamps (`lib/adminPlayTime.ts` explains the model). Admin-only.
 */
adminRoutes.get("/play-time", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  const parsed = playTimeQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return err(c, "VALIDATION", "invalid query", parsed.error.flatten());
  return ok(c, await buildAdminPlayTime(parsed.data.range ?? 30));
});

/** One player's posts and sessions on one local day, with each post's estimate. */
adminRoutes.get("/play-time/:userId", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  const userId = c.req.param("userId");
  if (!z.string().uuid().safeParse(userId).success) return err(c, "VALIDATION", "invalid user id");
  const parsed = playTimeDayQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return err(c, "VALIDATION", "invalid query", parsed.error.flatten());
  const day = await buildAdminPlayTimeDay(userId, parsed.data.day, parsed.data.tz);
  if (!day) return err(c, "NOT_FOUND", "user not found");
  return ok(c, day);
});

/**
 * Current App Store update-nudge values for one (client, platform), plus who
 * last changed them. Admin-only read for the dashboard form.
 */
adminRoutes.get("/client-release", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  const parsed = clientReleaseQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return err(c, "VALIDATION", "invalid query", parsed.error.flatten());
  c.header("Cache-Control", "no-store");
  return ok(c, await readClientRelease(getDb(), parsed.data.client, parsed.data.platform));
});

/**
 * Set the App Store update nudge. THE ONLY WRITE PATH for `client_releases`,
 * and it is the operator's alone: real-admin gate (an impersonating admin is
 * recorded as themselves), zod-validated. Agents, CI, scripts and jobs must
 * never call this — see docs/release-nudge-runbook.md. Nulls clear.
 */
adminRoutes.put("/client-release", async (c) => {
  const { denied, adminUserId } = await realAdmin(c);
  if (denied) return denied;
  const parsed = await parseJsonBody(c, updateClientReleaseSchema);
  if (!parsed.ok) return parsed.response;

  const db = getDb();
  await writeClientRelease(db, parsed.data, adminUserId);
  logger.info("client release nudge updated", {
    client: parsed.data.client,
    platform: parsed.data.platform,
    latest_version: parsed.data.latestVersion,
    minimum_version: parsed.data.minimumVersion,
    has_store_url: parsed.data.storeUrl !== null,
    has_message: parsed.data.message !== null,
    updated_by: adminUserId,
  });
  c.header("Cache-Control", "no-store");
  return ok(c, await readClientRelease(db, parsed.data.client, parsed.data.platform));
});

/**
 * Users the operator push panel can reach: everyone with at least one push
 * token, filtered by a case-insensitive substring of display name or email,
 * newest device first, capped at 500. Real-admin only.
 */
adminRoutes.get("/push/recipients", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  const parsed = adminPushRecipientsQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return err(c, "VALIDATION", "invalid query", parsed.error.flatten());
  c.header("Cache-Control", "no-store");
  return ok(
    c,
    await listAdminPushRecipients(getDb(), {
      q: parsed.data.q,
      remindersOnly: parsed.data.remindersOnly === "1",
    }),
  );
});

/**
 * Send one hand-written push to the selected users' devices. THE OPERATOR'S
 * ALONE, BY HAND, from the dashboard's Push tab: real-admin gate, zod body
 * with `confirm: "SEND"`, and the same objectionable-content filter as
 * user-authored text. Agents, CI, scripts and jobs must never call this —
 * see docs/push-runbook.md.
 */
adminRoutes.post("/push/send", async (c) => {
  const { denied, adminUserId } = await realAdmin(c);
  if (denied) return denied;
  const parsed = await parseJsonBody(c, adminPushSendSchema);
  if (!parsed.ok) return parsed.response;
  if (
    containsObjectionableContent(parsed.data.title) ||
    containsObjectionableContent(parsed.data.body)
  ) {
    return err(c, "VALIDATION", OBJECTIONABLE_CONTENT_MESSAGE, { code: "OBJECTIONABLE_CONTENT" });
  }

  const result = await sendAdminPush(getDb(), parsed.data);
  logger.info("admin_push_sent", {
    adminUserId,
    recipientCount: result.recipients,
    tokens: result.tokens,
    sent: result.sent,
    failed: result.failed,
    pruned: result.pruned,
    title: parsed.data.title,
  });
  c.header("Cache-Control", "no-store");
  return ok(c, result);
});

/**
 * In-app feedback for triage: one page of rows (optionally one status), in the
 * asked order, plus the count per status. Real-admin only.
 */
adminRoutes.get("/feedback", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  const parsed = adminFeedbackQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return err(c, "VALIDATION", "invalid query", parsed.error.flatten());
  c.header("Cache-Control", "no-store");
  return ok(c, await listAdminFeedback(getDb(), parsed.data, imageUrlMaker(c)));
});

/** Triage one feedback row: set its status and / or the private note. */
adminRoutes.patch("/feedback/:id", async (c) => {
  const { denied, adminUserId } = await realAdmin(c);
  if (denied) return denied;
  const id = c.req.param("id");
  if (!z.string().uuid().safeParse(id).success) return err(c, "NOT_FOUND", "feedback not found");
  const parsed = await parseJsonBody(c, updateFeedbackSchema);
  if (!parsed.ok) return parsed.response;
  const updated = await updateAdminFeedback(getDb(), id, parsed.data, imageUrlMaker(c));
  if (!updated) return err(c, "NOT_FOUND", "feedback not found");
  logger.info("feedback triaged", {
    feedbackId: id,
    status: updated.status,
    noteChanged: parsed.data.adminNote !== undefined,
    adminUserId,
  });
  c.header("Cache-Control", "no-store");
  return ok(c, updated);
});

/**
 * Answer a feedback row in the app, as the team. Real-admin only; the text
 * goes through the content filter like an operator push. The reply lands in
 * the sender's inbox and thread and is pushed to their devices
 * (lib/playerMessages.ts).
 */
adminRoutes.post("/feedback/:id/replies", async (c) => {
  const { denied, adminUserId } = await realAdmin(c);
  if (denied) return denied;
  const id = c.req.param("id");
  if (!z.string().uuid().safeParse(id).success) return err(c, "NOT_FOUND", "feedback not found");
  const parsed = await parseJsonBody(c, adminFeedbackReplySchema(adminUserId));
  if (!parsed.ok) return parsed.response;
  if (containsObjectionableContent(parsed.data.body)) {
    return err(c, "VALIDATION", OBJECTIONABLE_CONTENT_MESSAGE, { code: "OBJECTIONABLE_CONTENT" });
  }
  const db = getDb();
  const senderId = await feedbackSender(db, id);
  if (!senderId) return err(c, "NOT_FOUND", "feedback not found");
  const sent = await sendTeamMessage(
    db,
    {
      adminId: adminUserId,
      userId: senderId,
      feedbackId: id,
      imageKeys: parsed.data.imageKeys,
      body: parsed.data.body,
    },
    {
      imageUrl: imageUrlMaker(c),
      beforeInsert: async (tx) => {
        const { revision } = parsed.data;
        const [row] = await tx
          .select({ id: feedback.id })
          .from(feedback)
          .where(
            and(
              eq(feedback.id, id),
              revision !== undefined ? eq(feedback.inboxRevision, revision) : undefined,
            ),
          )
          .for("update");
        if (!row) throw new DeskConflict("New activity in this thread. Review it before sending.");
        await tx
          .update(feedback)
          .set({
            // Only an explicit admin move changes status on this side.
            inboxRevision: sql`inbox_revision+1`,
          })
          .where(eq(feedback.id, id));
      },
    },
  ).catch((e: unknown) => {
    if (e instanceof DeskConflict) return e;
    throw e;
  });
  if (sent instanceof DeskConflict) return err(c, "CONFLICT", sent.message);
  const { message, delivery } = sent;
  logger.info("feedback reply sent", {
    feedbackId: id,
    messageId: message.id,
    devices: delivery.devices,
    pushed: delivery.pushed,
    adminUserId,
  });
  const item = await loadAdminFeedbackItem(db, id, imageUrlMaker(c));
  if (!item) return err(c, "NOT_FOUND", "feedback not found");
  c.header("Cache-Control", "no-store");
  return ok(c, { item, delivery }, 201);
});

/** Direct conversations with players, newest activity first. Real-admin only. */
adminRoutes.get("/messages", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  c.header("Cache-Control", "no-store");
  return ok(c, { conversations: await listAdminConversations(getDb()) });
});

/** Players to write to, by name or email. Real-admin only. */
adminRoutes.get("/messages/users", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  const parsed = adminMessageUsersQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return err(c, "VALIDATION", "invalid query", parsed.error.flatten());
  c.header("Cache-Control", "no-store");
  return ok(c, { users: await searchMessageUsers(getDb(), parsed.data.q) });
});

/** One player's direct conversation with the team. Real-admin only. */
adminRoutes.get("/messages/:userId", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  const userId = c.req.param("userId");
  if (!z.string().uuid().safeParse(userId).success) return err(c, "NOT_FOUND", "user not found");
  const conversation = await loadAdminConversation(getDb(), userId);
  if (!conversation) return err(c, "NOT_FOUND", "user not found");
  c.header("Cache-Control", "no-store");
  return ok(c, conversation);
});

/**
 * Write to one player as the team: a row in their inbox and their direct
 * conversation, and a push to their devices. Real-admin only, content filter
 * like an operator push. One player per call, by hand from the dashboard's
 * Messages section; agents, scripts and jobs never call it (it sends a push:
 * docs/push-runbook.md).
 */
adminRoutes.post(
  "/messages",
  rateLimit({
    family: "v1.admin.messages.send",
    limit: 100,
    windowSec: 3600,
    key: (c) => c.get("impersonatorUserId") ?? c.get("userId") ?? null,
  }),
  async (c) => {
    const { denied, adminUserId } = await realAdmin(c);
    if (denied) return denied;
    const parsed = await parseJsonBody(c, adminSendMessageSchema);
    if (!parsed.ok) return parsed.response;
    if (containsObjectionableContent(parsed.data.body)) {
      return err(c, "VALIDATION", OBJECTIONABLE_CONTENT_MESSAGE, {
        code: "OBJECTIONABLE_CONTENT",
      });
    }
    const db = getDb();
    if (!(await loadAdminConversation(db, parsed.data.userId))) {
      return err(c, "NOT_FOUND", "user not found");
    }
    const { message, delivery } = await sendTeamMessage(db, {
      adminId: adminUserId,
      userId: parsed.data.userId,
      feedbackId: null,
      body: parsed.data.body,
    });
    logger.info("team message sent", {
      userId: parsed.data.userId,
      messageId: message.id,
      devices: delivery.devices,
      pushed: delivery.pushed,
      adminUserId,
    });
    const conversation = await loadAdminConversation(db, parsed.data.userId);
    c.header("Cache-Control", "no-store");
    return ok(c, { conversation, delivery }, 201);
  },
);

/**
 * What a "send to build" of these feedback rows would hand the Niteshift task:
 * the cleaned text of each row, anything about a row worth a second look, and
 * the exact payload. Sends and stores nothing. Real-admin only.
 */
adminRoutes.post("/feedback/builds/preview", async (c) => {
  const denied = await requireRealAdmin(c);
  if (denied) return denied;
  const parsed = await parseJsonBody(c, feedbackBuildPreviewSchema);
  if (!parsed.ok) return parsed.response;
  const preview = await previewFeedbackBuild(getDb(), parsed.data, imageUrlMaker(c));
  if (!preview) return err(c, "VALIDATION", "some of that feedback no longer exists");
  c.header("Cache-Control", "no-store");
  return ok(c, preview);
});

/**
 * Start a Niteshift task from selected feedback plus the operator's
 * instruction. THE OPERATOR'S ALONE, BY HAND, from the dashboard's Feedback
 * tab: real-admin gate, and the feedback text is read
 * from the database, never from the request. The task runs with repo and cloud
 * access and the feedback is user-written, so agents, CI, scripts and jobs must
 * never call this. Security model: lib/feedbackBuild.ts,
 * docs/feedback-build-runbook.md.
 */
adminRoutes.post(
  "/feedback/builds",
  rateLimit({
    family: "v1.admin.feedback.build",
    limit: 20,
    windowSec: 3600,
    key: (c) => c.get("impersonatorUserId") ?? c.get("userId") ?? null,
  }),
  async (c) => {
    const { denied, adminUserId } = await realAdmin(c);
    if (denied) return denied;
    const parsed = await parseJsonBody(c, feedbackBuildStartSchema);
    if (!parsed.ok) return parsed.response;

    const result = await startFeedbackBuild(getDb(), adminUserId, parsed.data, {
      imageUrl: imageUrlMaker(c),
    });
    c.header("Cache-Control", "no-store");
    if (!result.ok) {
      switch (result.reason) {
        case "missing_feedback":
          return err(c, "VALIDATION", "some of that feedback no longer exists");
        case "not_configured":
          // Not a server fault: 409, so it does not trip the 5xx alarm.
          return err(c, "CONFLICT", "send to build is not set up on this server", {
            code: "BUILD_NOT_CONFIGURED",
          });
        case "request_key_mismatch":
          return err(
            c,
            "CONFLICT",
            "This request key belongs to another task. Try sending again.",
            { code: FEEDBACK_BUILD_ERROR_CODES.keyMismatch },
          );
        case "in_progress":
          return err(c, "CONFLICT", "This build is still being sent. Wait, then check.", {
            code: FEEDBACK_BUILD_ERROR_CODES.inProgress,
            buildId: result.buildId,
          });
        case "unresolved":
          return err(
            c,
            "CONFLICT",
            "An earlier build of this feedback may have started a task. Check niteshift.dev and resolve it before sending again.",
            { code: FEEDBACK_BUILD_ERROR_CODES.unresolved, buildId: result.buildId },
          );
        case "outcome_unknown":
          return err(
            c,
            "INTERNAL",
            "Niteshift may have started the task. Check niteshift.dev before trying again.",
            { code: FEEDBACK_BUILD_ERROR_CODES.outcomeUnknown, buildId: result.buildId },
            502,
          );
        default:
          return err(
            c,
            "INTERNAL",
            "Niteshift did not accept the task. Nothing was started; you can try again.",
            { code: FEEDBACK_BUILD_ERROR_CODES.notAccepted, buildId: result.buildId },
            502,
          );
      }
    }
    const body = {
      buildId: result.buildId,
      taskUrl: result.taskUrl,
      taskUrls: result.taskUrls,
      dispatchStatus: "accepted" as const,
      replayed: result.replayed,
    };
    // A replay sent nothing: no second ping, and the same answer as the first time.
    if (result.replayed) return ok(c, body, 200);
    await notifyFeedbackBuild(adminUserId, { count: result.count, taskUrl: result.taskUrl });
    return ok(c, body, 201);
  },
);
