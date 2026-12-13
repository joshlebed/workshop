// Attached feedback images: what counts as a PNG or JPEG, the size caps, and
// that metadata (where and when a photo was taken) is gone before storing.

import { describe, expect, it } from "vitest";
import { cleanJpeg, cleanPng } from "./cleanImage.js";
import { isFeedbackImageKey, ownFeedbackImageKeys } from "./feedbackImages.js";

// --- builders ----------------------------------------------------------------

function segment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = marker;
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/** An EXIF APP1 payload: orientation, plus bytes standing in for a GPS block. */
function exif(orientation: number, little = false): Buffer {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4);
  tiff.write(little ? "II" : "MM", 0, "latin1");
  const w16 = (v: number, at: number) =>
    little ? tiff.writeUInt16LE(v, at) : tiff.writeUInt16BE(v, at);
  const w32 = (v: number, at: number) =>
    little ? tiff.writeUInt32LE(v, at) : tiff.writeUInt32BE(v, at);
  w16(42, 2);
  w32(8, 4);
  w16(1, 8);
  w16(0x0112, 10);
  w16(3, 12);
  w32(1, 14);
  w16(orientation, 18);
  return Buffer.concat([
    Buffer.from("Exif\0\0", "latin1"),
    tiff,
    Buffer.from("GPS 40.7128N 74.0060W"),
  ]);
}

function sof(width: number, height: number): Buffer {
  const payload = Buffer.alloc(6);
  payload[0] = 8;
  payload.writeUInt16BE(height, 1);
  payload.writeUInt16BE(width, 3);
  payload[5] = 1;
  return segment(0xc0, payload);
}

const SOI = Buffer.from([0xff, 0xd8]);
const SCAN = Buffer.concat([
  segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
  Buffer.from("pixels"),
  Buffer.from([0xff, 0xd9]),
]);
const JFIF = segment(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1"));
const ICC = segment(0xe2, Buffer.from("ICC_PROFILE\0colour", "latin1"));

function jpeg(parts: Buffer[]): Buffer {
  return Buffer.concat([SOI, ...parts, SCAN]);
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data, Buffer.alloc(4)]); // CRC is not checked
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function ihdr(width: number, height: number): Buffer {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 8;
  data[9] = 6;
  return chunk("IHDR", data);
}

// --- tests ---------------------------------------------------------------------

describe("cleanJpeg", () => {
  it("drops EXIF, IPTC and comments, and keeps what draws the picture", () => {
    const input = jpeg([
      JFIF,
      segment(0xe1, exif(1)),
      segment(
        0xe1,
        Buffer.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>home address</x:xmpmeta>", "latin1"),
      ),
      ICC,
      segment(0xed, Buffer.from("Photoshop 3.0 IPTC caption", "latin1")),
      segment(0xfe, Buffer.from("a comment")),
      segment(0xeb, Buffer.from("vendor block")),
      sof(1206, 2622),
    ]);
    const cleaned = cleanJpeg(input);
    expect(cleaned).not.toBeNull();
    const text = cleaned?.toString("latin1") ?? "";
    for (const gone of [
      "GPS",
      "Exif",
      "xmpmeta",
      "home address",
      "IPTC",
      "a comment",
      "vendor block",
    ]) {
      expect(text).not.toContain(gone);
    }
    // Byte for byte: start marker, JFIF, colour profile, frame header, scan.
    expect(cleaned).toEqual(Buffer.concat([SOI, JFIF, ICC, sof(1206, 2622), SCAN]));
  });

  it("drops metadata between scans and trailing bytes, and rejects a missing end marker", () => {
    const first = jpeg([sof(20, 20)]).subarray(0, -2);
    const extra = segment(0xfe, Buffer.from("private"));
    const input = Buffer.concat([first, extra, SCAN, extra]);
    expect(cleanJpeg(input)).toEqual(Buffer.concat([first, SCAN]));
    expect(cleanJpeg(first)).toBeNull();
  });

  it("keeps a photo's rotation and nothing else from its EXIF", () => {
    for (const little of [false, true]) {
      const cleaned = cleanJpeg(jpeg([JFIF, segment(0xe1, exif(6, little)), sof(4032, 3024)]));
      const text = cleaned?.toString("latin1") ?? "";
      expect(text).not.toContain("GPS");
      // One small EXIF segment right after the start marker, saying orientation 6.
      expect(cleaned?.subarray(2, 6)).toEqual(Buffer.from([0xff, 0xe1, 0x00, 0x22]));
      expect(cleaned?.[2 + 29]).toBe(6);
      expect(cleaned?.length).toBe(2 + 36 + JFIF.length + sof(1, 1).length + SCAN.length);
    }
  });

  it("refuses what is not a well-formed JPEG", () => {
    expect(cleanJpeg(Buffer.from("not an image at all"))).toBeNull();
    expect(cleanJpeg(Buffer.concat([PNG_SIG, ihdr(1, 1)]))).toBeNull();
    // No frame header before the scan.
    expect(cleanJpeg(jpeg([JFIF]))).toBeNull();
    // A segment that claims to run past the end of the file.
    const lying = Buffer.concat([SOI, Buffer.from([0xff, 0xe1, 0xff, 0xff, 1, 2, 3])]);
    expect(cleanJpeg(lying)).toBeNull();
    // Cut off before the scan starts.
    expect(cleanJpeg(Buffer.concat([SOI, JFIF, sof(10, 10)]))).toBeNull();
  });

  it("refuses a picture that declares an enormous size", () => {
    expect(cleanJpeg(jpeg([sof(12_000, 12_000)]))).not.toBeNull();
    expect(cleanJpeg(jpeg([sof(12_001, 10)]))).toBeNull();
    expect(cleanJpeg(jpeg([sof(10, 65_000)]))).toBeNull();
    expect(cleanJpeg(jpeg([sof(0, 10)]))).toBeNull();
  });
});

describe("cleanPng", () => {
  const idat = chunk("IDAT", Buffer.from("pixels"));
  const iend = chunk("IEND", Buffer.alloc(0));

  it("drops text, EXIF and timestamp chunks, and keeps the rest in order", () => {
    const input = Buffer.concat([
      PNG_SIG,
      ihdr(1206, 2622),
      chunk("tEXt", Buffer.from("Author\0Jane Doe")),
      chunk("iTXt", Buffer.from("XML:com.adobe.xmp home address")),
      chunk("eXIf", Buffer.from("GPS 40.7128N")),
      chunk("tIME", Buffer.alloc(7)),
      chunk("sRGB", Buffer.from([0])),
      idat,
      iend,
      Buffer.from("trailing junk after the image"),
    ]);
    const cleaned = cleanPng(input);
    expect(cleaned).toEqual(
      Buffer.concat([PNG_SIG, ihdr(1206, 2622), chunk("sRGB", Buffer.from([0])), idat, iend]),
    );
  });

  it("refuses what is not a well-formed PNG, or is enormous", () => {
    expect(cleanPng(Buffer.from("not an image"))).toBeNull();
    expect(cleanPng(jpeg([sof(1, 1)]))).toBeNull();
    // No end chunk.
    expect(cleanPng(Buffer.concat([PNG_SIG, ihdr(10, 10), idat]))).toBeNull();
    // First chunk is not the header.
    expect(cleanPng(Buffer.concat([PNG_SIG, idat, iend]))).toBeNull();
    // A chunk that claims to run past the end.
    const lying = Buffer.concat([
      PNG_SIG,
      ihdr(10, 10),
      Buffer.from([0x7f, 0xff, 0xff, 0xff]),
      Buffer.from("IDAT"),
    ]);
    expect(cleanPng(lying)).toBeNull();
    expect(cleanPng(Buffer.concat([PNG_SIG, ihdr(12_001, 10), idat, iend]))).toBeNull();
    expect(cleanPng(Buffer.concat([PNG_SIG, ihdr(10, 0), idat, iend]))).toBeNull();
  });
});

describe("image keys", () => {
  const me = "00000000-0000-4000-8000-0000000000aa";
  const other = "00000000-0000-4000-8000-0000000000bb";
  const key = (owner: string, hash: string, kind = "feedback") => `${kind}/${owner}/${hash}.png`;

  it("keeps only this writer's feedback images, once each, up to the limit", () => {
    const mine = ["0", "1", "2", "3"].map((n) => key(me, n.repeat(16)));
    expect(
      ownFeedbackImageKeys(
        [
          mine[0] ?? "",
          key(other, "a".repeat(16)), // someone else's upload
          key(me, "b".repeat(16), "avatars"), // not a feedback image
          "feedback/../../secret.png",
          "https://evil.example/x.png",
          mine[0] ?? "", // repeat
          mine[1] ?? "",
          mine[2] ?? "",
          mine[3] ?? "", // over the limit
        ],
        me,
      ),
    ).toEqual(mine.slice(0, 3));
    expect(ownFeedbackImageKeys([], me)).toEqual([]);
  });

  it("tells a feedback image key from any other", () => {
    expect(isFeedbackImageKey(key(me, "a".repeat(16)))).toBe(true);
    expect(isFeedbackImageKey(key(me, "a".repeat(16), "avatars"))).toBe(false);
    expect(isFeedbackImageKey("feedback/x/y.png")).toBe(false);
  });
});
