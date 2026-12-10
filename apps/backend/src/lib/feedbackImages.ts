// Images attached to feedback (screenshots, the odd photo). Uploaded one at a
// time (`POST /v1/feedback/images`), stored like every other picture
// (`lib/images.ts`, kind `feedback`), and named by key on the feedback row.
//
// These files are opened by the operator and, through "send to build", fetched
// by a coding agent, so an upload is checked harder than a profile picture:
//
//   - PNG or JPEG only, proven by parsing the file, not by its label.
//   - A size cap in bytes and in pixels (a small file can declare a huge image).
//   - Metadata is removed before storing. A photo's EXIF block carries where
//     and when it was taken; nobody sending a bug report means to send that.
//     Only what is needed to draw the picture stays (and a JPEG's orientation).
//
// The stored bytes are never executed or rendered by the backend.

import { FEEDBACK_IMAGE_MAX_BYTES, FEEDBACK_MAX_IMAGES } from "@workshop/shared/feedback";
import { imageStorageAvailable } from "./imageStorage.js";
import { isImageKey, isImageKeyOf, storeImageBytes } from "./images.js";

/** Longest side, in pixels, an attached image may declare. */
const MAX_DIMENSION = 12_000;

const DATA_URL_RE = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/]+={0,2})$/;

/** Upper bound on the `data:` URL's length, for the request schema. */
export const FEEDBACK_IMAGE_DATA_URL_MAX_CHARS = Math.ceil((FEEDBACK_IMAGE_MAX_BYTES * 4) / 3) + 64;

type Cleaned = { body: Buffer; ext: "png" | "jpg" } | null;

// --- JPEG ----------------------------------------------------------------------

/** EXIF orientation (1–8) from an APP1 payload, or null when it has none. */
function exifOrientation(payload: Buffer): number | null {
  if (payload.length < 14 || payload.toString("latin1", 0, 6) !== "Exif\u0000\u0000") return null;
  const tiff = payload.subarray(6);
  const order = tiff.toString("latin1", 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const little = order === "II";
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** A minimal EXIF APP1 segment that says only how to rotate the picture. */
function orientationSegment(orientation: number): Buffer {
  return Buffer.from([
    0xff,
    0xe1,
    0x00,
    0x22, // APP1, 34 bytes follow (including these two)
    0x45,
    0x78,
    0x69,
    0x66,
    0x00,
    0x00, // "Exif\0\0"
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08, // big-endian TIFF, IFD at 8
    0x00,
    0x01, // one entry
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation,
    0x00,
    0x00, // Orientation
    0x00,
    0x00,
    0x00,
    0x00, // no next IFD
  ]);
}

/** Markers that start a frame and carry the picture's size. */
function isFrameHeader(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/**
 * The JPEG with every metadata segment dropped: EXIF and XMP (APP1), IPTC
 * (APP13), comments and vendor blocks. JFIF (APP0), colour profiles (APP2) and
 * Adobe's colour transform (APP14) stay, since the picture decodes wrongly
 * without them. A non-default orientation is written back on its own.
 * Null when the bytes are not a well-formed JPEG or the picture is too large.
 */
export function cleanJpeg(input: Buffer): Buffer | null {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) return null;
  const kept: Buffer[] = [];
  let orientation = 1;
  let sawFrame = false;
  let at = 2;
  while (at + 4 <= input.length) {
    if (input[at] !== 0xff) return null;
    const marker = input[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xda) {
      // Start of scan: the compressed picture runs to the end of the file.
      if (!sawFrame) return null;
      const head = [input.subarray(0, 2)];
      if (orientation !== 1) head.push(orientationSegment(orientation));
      return Buffer.concat([...head, ...kept, input.subarray(at)]);
    }
    const length = input.readUInt16BE(at + 2);
    if (length < 2 || at + 2 + length > input.length) return null;
    const segment = input.subarray(at, at + 2 + length);
    if (isFrameHeader(marker)) {
      if (length < 7) return null;
      const height = segment.readUInt16BE(5);
      const width = segment.readUInt16BE(7);
      if (width === 0 || height === 0 || width > MAX_DIMENSION || height > MAX_DIMENSION) {
        return null;
      }
      sawFrame = true;
    }
    if (marker === 0xe1) {
      orientation = exifOrientation(segment.subarray(4)) ?? orientation;
    } else {
      const isAppOrComment = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
      const needed = marker === 0xe0 || marker === 0xe2 || marker === 0xee;
      if (!isAppOrComment || needed) kept.push(segment);
    }
    at += 2 + length;
  }
  return null;
}

// --- PNG -----------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Chunks that describe the file rather than draw it. */
const PNG_METADATA = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

/**
 * The PNG without its text, EXIF and timestamp chunks. Null when the bytes are
 * not a well-formed PNG or the picture is too large.
 */
export function cleanPng(input: Buffer): Buffer | null {
  if (input.length < 8 || !input.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  const kept: Buffer[] = [PNG_SIGNATURE];
  let at = 8;
  let first = true;
  while (at + 12 <= input.length) {
    const length = input.readUInt32BE(at);
    const type = input.toString("latin1", at + 4, at + 8);
    const end = at + 12 + length;
    if (end > input.length) return null;
    if (first) {
      if (type !== "IHDR" || length !== 13) return null;
      const width = input.readUInt32BE(at + 8);
      const height = input.readUInt32BE(at + 12);
      if (width === 0 || height === 0 || width > MAX_DIMENSION || height > MAX_DIMENSION) {
        return null;
      }
      first = false;
    }
    if (!PNG_METADATA.has(type)) kept.push(input.subarray(at, end));
    if (type === "IEND") return Buffer.concat(kept);
    at = end;
  }
  return null;
}

// --- Upload --------------------------------------------------------------------

function cleanUpload(dataUrl: string): Cleaned | "too_large" {
  const match = dataUrl.match(DATA_URL_RE);
  if (!match) return null;
  const raw = Buffer.from(match[2] ?? "", "base64");
  if (raw.length > FEEDBACK_IMAGE_MAX_BYTES) return "too_large";
  // The bytes pick the parser, not the label: iOS's image picker hands back
  // JPEG base64 for a PNG screenshot while still reporting `image/png`, and an
  // old client labels the upload from that. The parser then decides whether
  // the file really is that format.
  if (raw.subarray(0, 8).equals(PNG_SIGNATURE)) {
    const body = cleanPng(raw);
    return body ? { body, ext: "png" } : null;
  }
  const body = cleanJpeg(raw);
  return body ? { body, ext: "jpg" } : null;
}

export type StoreFeedbackImageResult =
  | { ok: true; key: string }
  | { ok: false; reason: "invalid" | "too_large" | "unavailable" };

/** Check, clean and store one uploaded image for `ownerId`. */
export async function storeFeedbackImage(
  ownerId: string,
  dataUrl: string,
): Promise<StoreFeedbackImageResult> {
  const cleaned = cleanUpload(dataUrl);
  if (cleaned === "too_large") return { ok: false, reason: "too_large" };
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
