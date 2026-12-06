// `POST /v1/feedback` — HighScore's Feedback sheet. Stores one `feedback` row
// and pings #workshop-admin; the admin dashboard's Feedback tab triages it
// (`/v1/admin/feedback*` in routes/v1/admin.ts). Rules live in lib/feedback.ts.

import { type CreateFeedbackResponse, FEEDBACK_DAILY_LIMIT } from "@workshop/shared/feedback";
import { Hono } from "hono";
import { getDb } from "../../db/client.js";
import { createFeedback, createFeedbackSchema } from "../../lib/feedback.js";
import { notifyFeedback } from "../../lib/opsNotifications.js";
import { parseJsonBody } from "../../lib/request.js";
import { ok } from "../../lib/response.js";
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
