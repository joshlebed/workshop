// `POST /v1/feedback` — HighScore's Feedback sheet. Stores one `feedback` row
// and pings #workshop-admin; the admin dashboard's Feedback tab triages it
// (`/v1/admin/feedback*` in routes/v1/admin.ts). Rules live in lib/feedback.ts.
// `GET /mine` and `POST /replies` are the player's side of the threads with the
// team (lib/playerMessages.ts).

import {
  type CreateFeedbackResponse,
  DIRECT_THREAD_ID,
  FEEDBACK_DAILY_LIMIT,
  FEEDBACK_IMAGE_DAILY_LIMIT,
  type MyFeedbackResponse,
  PLAYER_REPLY_DAILY_LIMIT,
  type PlayerReplyResponse,
  type UploadFeedbackImageResponse,
} from "@workshop/shared/feedback";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { createFeedback, createFeedbackSchema } from "../../lib/feedback.js";
import {
  FEEDBACK_IMAGE_DATA_URL_MAX_CHARS,
  type StoreFeedbackImageResult,
  storeFeedbackImage,
} from "../../lib/feedbackImages.js";
import { imageUrlForClient, imageUrlMaker } from "../../lib/images.js";
import { logger } from "../../lib/logger.js";
import { notifyFeedback, notifyPlayerReply } from "../../lib/opsNotifications.js";
import { loadMyThreads, playerReplySchema, replyAsPlayer } from "../../lib/playerMessages.js";
import { parseJsonBody } from "../../lib/request.js";
import { err, ok } from "../../lib/response.js";
import { requireAuth } from "../../middleware/auth.js";
import { rateLimit } from "../../middleware/rate-limit.js";

export const feedbackRoutes = new Hono();
feedbackRoutes.use("*", requireAuth);

feedbackRoutes.post(
  "/",
  rateLimit({
    family: "v1.feedback.create",
    limit: FEEDBACK_DAILY_LIMIT,
    windowSec: 86_400,
    // The writer: the admin themselves while impersonating, never the account they view.
    key: (c) => c.get("impersonatorUserId") ?? c.get("userId") ?? null,
  }),
  async (c) => {
    const authorId = c.get("impersonatorUserId") ?? c.get("userId");
    const parsed = await parseJsonBody(c, createFeedbackSchema);
    if (!parsed.ok) return parsed.response;

    const created = await createFeedback(getDb(), authorId, parsed.data);
    await notifyFeedback(authorId, created);
    const response: CreateFeedbackResponse = { feedbackId: created.id };
    return ok(c, response, 201);
  },
);

const uploadImageSchema = z.object({ image: z.string() });

/**
 * Upload one image to attach to feedback: a PNG or JPEG as a base64 `data:`
 * URL. The file is parsed, capped in bytes and pixels, and stored without its
 * metadata (`lib/feedbackImages.ts`). The key it returns goes in the feedback
 * message's `imageKeys`; an image never attached is just an unused file.
 */
feedbackRoutes.post(
  "/images",
  rateLimit({
    family: "v1.feedback.image",
    limit: FEEDBACK_IMAGE_DAILY_LIMIT,
    windowSec: 86_400,
    key: (c) => c.get("impersonatorUserId") ?? c.get("userId") ?? null,
  }),
  async (c) => {
    const authorId = c.get("impersonatorUserId") ?? c.get("userId");
    const parsed = await parseJsonBody(c, uploadImageSchema);
    if (!parsed.ok) return parsed.response;
    // Too long to be an image under the cap: say so without decoding it.
    const stored: StoreFeedbackImageResult =
      parsed.data.image.length > FEEDBACK_IMAGE_DATA_URL_MAX_CHARS
        ? { ok: false, reason: "too_large" }
        : await storeFeedbackImage(authorId, parsed.data.image);
    if (!stored.ok) {
      if (stored.reason === "too_large") {
        return err(c, "VALIDATION", "image is too large", { code: "IMAGE_TOO_LARGE" });
      }
      if (stored.reason === "invalid") {
        return err(c, "VALIDATION", "image must be a PNG or JPEG", { code: "IMAGE_INVALID" });
      }
      return err(c, "INTERNAL", "images are unavailable right now", undefined, 503);
    }
    const response: UploadFeedbackImageResponse = {
      key: stored.key,
      url: imageUrlForClient(c, stored.key) ?? "",
    };
    return ok(c, response, 201);
  },
);

/**
 * The viewer's threads with the team: every feedback they sent, with the
 * messages about it, and the direct conversation once the team has written.
 * While an admin impersonates, it is the account being viewed.
 */
feedbackRoutes.get("/mine", async (c) => {
  const query = z
    .union([z.literal(DIRECT_THREAD_ID), z.string().uuid()])
    .optional()
    .safeParse(c.req.query("thread"));
  if (!query.success) return err(c, "NOT_FOUND", "Conversation unavailable.");
  const threads = await loadMyThreads(getDb(), c.get("userId"), imageUrlMaker(c), query.data);
  c.header("Cache-Control", "no-store");
  const response: MyFeedbackResponse = { threads };
  return ok(c, response);
});

/**
 * The viewer answers the team in one of their threads (`lib/playerMessages.ts`
 * has the rules). Never while impersonating: the admin would be writing as the
 * player.
 */
feedbackRoutes.post(
  "/replies",
  rateLimit({
    family: "v1.feedback.reply",
    limit: PLAYER_REPLY_DAILY_LIMIT,
    windowSec: 86_400,
    key: (c) => c.get("userId") ?? null,
  }),
  async (c) => {
    if (c.get("impersonatorUserId")) {
      return err(c, "FORBIDDEN", "stop impersonating before replying as this player", {
        code: "IMPERSONATION_ACTIVE",
      });
    }
    const userId = c.get("userId");
    const parsed = await parseJsonBody(c, playerReplySchema);
    if (!parsed.ok) return parsed.response;
    const result = await replyAsPlayer(getDb(), userId, parsed.data, imageUrlMaker(c));
    if (!result.ok) {
      if (result.reason === "not_open") {
        return err(c, "CONFLICT", "you can answer once HighScore has replied", {
          code: "REPLY_NOT_OPEN",
        });
      }
      return err(c, "NOT_FOUND", "conversation not found");
    }
    logger.info("player reply sent", { feedbackId: result.feedbackId, userId });
    await notifyPlayerReply(userId, { body: parsed.data.body, feedbackId: result.feedbackId });
    const response: PlayerReplyResponse = { thread: result.thread };
    return ok(c, response, 201);
  },
);
