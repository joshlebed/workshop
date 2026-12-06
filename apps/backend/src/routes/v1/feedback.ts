// `POST /v1/feedback` — HighScore's Feedback sheet. Stores one `feedback` row
// and pings #workshop-admin; the admin dashboard's Feedback tab triages it
// (`/v1/admin/feedback*` in routes/v1/admin.ts). Rules live in lib/feedback.ts.

import {
  type CreateFeedbackResponse,
  FEEDBACK_DAILY_LIMIT,
  FEEDBACK_IMAGE_DAILY_LIMIT,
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
import { imageUrlForClient } from "../../lib/images.js";
import { notifyFeedback } from "../../lib/opsNotifications.js";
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
