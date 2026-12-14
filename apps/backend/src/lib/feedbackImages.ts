// Feedback and avatars share the same container and privacy checks.

import { FEEDBACK_IMAGE_MAX_BYTES, FEEDBACK_MAX_IMAGES } from "@workshop/shared/feedback";
import { z } from "zod";
import { cleanImage } from "./cleanImage.js";
import { imageStorageAvailable } from "./imageStorage.js";
import { isImageKey, isImageKeyOf, storeImageBytes } from "./images.js";

const feedbackImageKeysSchema = z.array(z.string().max(200)).max(20).optional().catch(undefined);

// Filter before testing for an empty message. A malformed or foreign key
// must never count as the only content of a report or reply.
export function feedbackContentFields(ownerId: string, limit: number) {
  return {
    body: z
      .string()
      .default("")
      .transform((s) => s.replaceAll("\u0000", "").trim())
      .pipe(z.string().max(limit)),
    imageKeys: feedbackImageKeysSchema.transform((keys) =>
      ownFeedbackImageKeys(keys ?? [], ownerId),
    ),
  };
}

export function hasFeedbackContent(input: { body: string; imageKeys: string[] }) {
  return input.body.length > 0 || input.imageKeys.length > 0;
}

const DATA_URL_RE = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/]+={0,2})$/;

/** Upper bound on the `data:` URL's length, for the request schema. */
export const FEEDBACK_IMAGE_DATA_URL_MAX_CHARS = Math.ceil((FEEDBACK_IMAGE_MAX_BYTES * 4) / 3) + 64;

export type StoreFeedbackImageResult =
  { ok: true; key: string } | { ok: false; reason: "invalid" | "too_large" | "unavailable" };

/** Check, clean and store one uploaded image for `ownerId`. */
export async function storeFeedbackImage(
  ownerId: string,
  dataUrl: string,
): Promise<StoreFeedbackImageResult> {
  const match = dataUrl.match(DATA_URL_RE);
  if (!match) return { ok: false, reason: "invalid" };
  const raw = Buffer.from(match[2] ?? "", "base64");
  if (raw.length > FEEDBACK_IMAGE_MAX_BYTES) return { ok: false, reason: "too_large" };
  const cleaned = cleanImage(raw);
  if (!cleaned) return { ok: false, reason: "invalid" };
  if (!imageStorageAvailable()) return { ok: false, reason: "unavailable" };
  return { ok: true, key: await storeImageBytes("feedback", ownerId, cleaned.body, cleaned.ext) };
}

/**
 * The keys a feedback row may keep out of what a client sent: images this
 * writer uploaded for feedback, without repeats, up to the limit. Anything
 * else is dropped, never an error: a message is not refused over a bad key.
 */
export function ownFeedbackImageKeys(candidates: readonly string[], ownerId: string): string[] {
  const own = candidates.filter((key) => isImageKeyOf(key, "feedback", ownerId));
  return [...new Set(own)].slice(0, FEEDBACK_MAX_IMAGES);
}

/** Whether a stored key names a feedback image (and not some other kind of picture). */
export function isFeedbackImageKey(key: string): boolean {
  return isImageKey(key) && key.startsWith("feedback/");
}
