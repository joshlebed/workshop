import { encode } from "jpeg-js";
import { exifOrientation } from "./cleanImage.js";
import { type Rendered, render } from "./iconRaster.js";
import { readImageDimensions } from "./link-preview/image-validation.js";
import { logger } from "./logger.js";

/**
 * A square copy of a picture at the size the apps draw it, so a phone never
 * downloads a 1200px photo for a 32px circle. The middle of the picture is
 * kept, which is what the apps show of one that is not square.
 *
 * A picture with no see-through pixels becomes a JPEG, anything else a PNG.
 */

export interface SmallPicture {
  contentType: "image/png" | "image/jpeg";
  body: Buffer;
}

const JPEG_QUALITY = 70;
/** The picture is drawn up to this many times too large and averaged down, or fine detail turns to noise. */
const MAX_OVERSAMPLE = 4;
/** An sRGB or Display P3 profile is under 4 KB; anything larger is not worth sending. */
const MAX_PROFILE_BYTES = 4096;

/** What a JPEG says about itself that its pixels do not: how to turn it, and what its colours mean. */
function jpegNotes(body: Buffer): { orientation: number; profile: Buffer | null } {
  let orientation = 1;
  let profile: Buffer | null = null;
  let at = 2;
  while (at + 4 <= body.length && body[at] === 0xff) {
    const marker = body[at + 1] ?? 0;
    if (marker === 0xda) break;
    const end = at + 2 + body.readUInt16BE(at + 2);
    if (end > body.length) break;
    const segment = body.subarray(at, end);
    if (marker === 0xe1) orientation = exifOrientation(segment.subarray(4)) ?? orientation;
    // Bytes 34-37 of the segment are the profile's colour space.
    if (
      marker === 0xe2 &&
      segment.length <= MAX_PROFILE_BYTES &&
      segment.toString("latin1", 4, 15) === "ICC_PROFILE" &&
      segment.toString("latin1", 34, 38) === "RGB "
    ) {
      profile = segment;
    }
    at = end;
  }
  return { orientation, profile };
}

/** SVG `matrix()` for each EXIF orientation, about the centre of a `size` square. */
function turn(orientation: number, size: number): string {
  const s = size;
  const matrices: Record<number, string> = {
    2: `-1 0 0 1 ${s} 0`,
    3: `-1 0 0 -1 ${s} ${s}`,
    4: `1 0 0 -1 0 ${s}`,
    5: "0 1 1 0 0 0",
    6: `0 1 -1 0 ${s} 0`,
    7: `0 -1 -1 0 ${s} ${s}`,
    8: `0 -1 1 0 0 ${s}`,
  };
  return `matrix(${matrices[orientation] ?? "1 0 0 1 0 0"})`;
}

function isOpaque(pixels: Uint8Array): boolean {
  for (let i = 3; i < pixels.length; i += 4) if ((pixels[i] ?? 0) < 255) return false;
  return true;
}

/** Each output pixel is the average of a `factor` x `factor` block. */
function averageDown(pixels: Uint8Array, edge: number, factor: number): Buffer {
  const out = Buffer.alloc(edge * edge * 4, 255);
  const stride = edge * factor * 4;
  const count = factor * factor;
  for (let y = 0; y < edge; y++) {
    for (let x = 0; x < edge; x++) {
      for (let channel = 0; channel < 3; channel++) {
        let sum = 0;
        for (let dy = 0; dy < factor; dy++) {
          let from = (y * factor + dy) * stride + x * factor * 4 + channel;
          for (let dx = 0; dx < factor; dx++, from += 4) sum += pixels[from] ?? 0;
        }
        out[(y * edge + x) * 4 + channel] = Math.round(sum / count);
      }
    }
  }
  return out;
}

/** The picture itself when a copy would be no smaller. Null when it cannot be drawn. */
export async function shrinkPicture(body: Buffer, maxEdge: number): Promise<SmallPicture | null> {
  const isJpeg = body[0] === 0xff && body[1] === 0xd8;
  const isPng = body[0] === 0x89 && body[1] === 0x50;
  if (!isJpeg && !isPng) return null;
  const size = readImageDimensions(body);
  if (!size) return null;
  const shorter = Math.min(size.width, size.height);
  const edge = Math.min(maxEdge, shorter);
  if (edge < 1) return null;
  const { orientation, profile } = isJpeg ? jpegNotes(body) : { orientation: 1, profile: null };

  const draw = (at: number): Promise<Rendered | null> =>
    render(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${at}" height="${at}" viewBox="0 0 ${at} ${at}"><g transform="${turn(orientation, at)}"><image width="${at}" height="${at}" preserveAspectRatio="xMidYMid slice" xlink:href="data:image/${isJpeg ? "jpeg" : "png"};base64,${body.toString("base64")}"/></g></svg>`,
      at,
    );

  const startedAt = Date.now();
  const factor = Math.min(MAX_OVERSAMPLE, Math.max(1, Math.round(shorter / edge)));
  const large = await draw(edge * factor);
  if (!large) return null;

  let small: SmallPicture;
  if (isOpaque(large.pixels)) {
    const jpeg = encode(
      { width: edge, height: edge, data: averageDown(large.pixels, edge, factor) },
      JPEG_QUALITY,
    ).data;
    small = {
      contentType: "image/jpeg",
      body: profile ? Buffer.concat([jpeg.subarray(0, 2), profile, jpeg.subarray(2)]) : jpeg,
    };
  } else {
    const png = factor === 1 ? large.png : (await draw(edge))?.png;
    if (!png) return null;
    small = { contentType: "image/png", body: png };
  }
  logger.info("picture shrunk", {
    from: body.byteLength,
    to: small.body.byteLength,
    ms: Date.now() - startedAt,
  });
  return small.body.byteLength < body.byteLength
    ? small
    : { contentType: isJpeg ? "image/jpeg" : "image/png", body };
}
