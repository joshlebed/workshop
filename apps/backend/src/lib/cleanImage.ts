// Inspect uploaded JPEG and PNG containers without allocating a bitmap. Keep
// rotation and colour information, and remove personal metadata before storage.
/** Longest side, in pixels, an attached image may declare. */
const MAX_DIMENSION = 12_000;

type Cleaned = { body: Buffer; ext: "png" | "jpg" } | null;

// --- JPEG ----------------------------------------------------------------------

/** EXIF orientation (1–8) from an APP1 payload, or null when it has none. */
export function exifOrientation(payload: Buffer): number | null {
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
  let sawScan = false;
  while (at + 2 <= input.length) {
    if (input[at] !== 0xff) return null;
    const marker = input[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xd9) {
      if (!sawScan) return null;
      const head = [input.subarray(0, 2)];
      if (orientation !== 1) head.push(orientationSegment(orientation));
      return Buffer.concat([...head, ...kept, input.subarray(at, at + 2)]);
    }
    if (at + 4 > input.length) return null;
    const length = input.readUInt16BE(at + 2);
    if (length < 2 || at + 2 + length > input.length) return null;
    const segment = input.subarray(at, at + 2 + length);
    if (marker === 0xda) {
      if (!sawFrame || length < 6) return null;
      // A progressive JPEG can have metadata between scans. Skip stuffed
      // bytes and restart markers, then resume parsing at the next segment.
      const start = at;
      at += 2 + length;
      const pixels = at;
      while (at + 1 < input.length) {
        if (input[at] !== 0xff) {
          at++;
          continue;
        }
        const next = input[at + 1] ?? 0;
        if (next !== 0 && (next < 0xd0 || next > 0xd7)) break;
        at += 2;
      }
      if (at === pixels) return null;
      kept.push(input.subarray(start, at));
      sawScan = true;
      continue;
    }
    if (isFrameHeader(marker)) {
      if (length < 7 || sawFrame) return null;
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
      if (!isAppOrComment) kept.push(segment);
      else if (
        marker === 0xe0 &&
        segment.length >= 18 &&
        segment.toString("latin1", 4, 9) === "JFIF\0"
      ) {
        // Remove any embedded thumbnail along with the other metadata.
        const header = Buffer.from(segment.subarray(0, 18));
        header.writeUInt16BE(16, 2);
        header.fill(0, 16);
        kept.push(header);
      } else if (marker === 0xe2 && segment.toString("latin1", 4, 16) === "ICC_PROFILE\0") {
        kept.push(segment);
      } else if (marker === 0xee && length === 14 && segment.toString("latin1", 4, 9) === "Adobe") {
        kept.push(segment);
      }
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
  let sawPixels = false;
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
    } else if (type === "IHDR") return null;
    if (type === "IDAT" && length > 0) sawPixels = true;
    if (type === "IEND" && (!sawPixels || length !== 0)) return null;
    if (!PNG_METADATA.has(type)) kept.push(input.subarray(at, end));
    if (type === "IEND") return Buffer.concat(kept);
    at = end;
  }
  return null;
}

export function cleanImage(raw: Buffer): Cleaned {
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
