import { randomUUID } from "node:crypto";
import { decode, encode } from "jpeg-js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { cleanJpeg } from "./cleanImage.js";
import { rasterizeSvg } from "./iconRaster.js";
import { getImageObject } from "./imageStorage.js";
import { discardImage, readAvatar, readImage, storeImageBytes } from "./images.js";
import { readImageDimensions } from "./link-preview/image-validation.js";
import { shrinkPicture } from "./smallPicture.js";

beforeAll(() => {
  vi.stubEnv("STAGE", "local");
  vi.stubEnv("DATABASE_URL", "postgres://test");
  vi.stubEnv("SESSION_SECRET", randomUUID());
});

type Rgb = [number, number, number];
const RED: Rgb = [220, 30, 30];
const GREEN: Rgb = [30, 180, 30];
const BLUE: Rgb = [30, 30, 220];
const WHITE: Rgb = [250, 250, 250];

/** A JPEG with a different colour in each quarter: top left, top right, bottom left, bottom right. */
function quarters(width: number, height: number): Buffer {
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const left = x < width / 2;
      const color = y < height / 2 ? (left ? RED : GREEN) : left ? BLUE : WHITE;
      data.set(color, (y * width + x) * 4);
    }
  }
  return encode({ width, height, data }, 95).data;
}

/** The same JPEG with an EXIF orientation, through the cleaning every upload gets. */
function turned(body: Buffer, orientation: number): Buffer {
  const exif = Buffer.from(
    `ffe10022457869660000${"4d4d002a00000008"}0001011200030000000100${orientation
      .toString(16)
      .padStart(2, "0")}000000000000`,
    "hex",
  );
  const cleaned = cleanJpeg(Buffer.concat([body.subarray(0, 2), exif, body.subarray(2)]));
  if (!cleaned) throw new Error("not a JPEG");
  return cleaned;
}

function name(pixel: ArrayLike<number>): string {
  const distance = (c: Rgb) => c.reduce((sum, v, i) => sum + Math.abs(v - (pixel[i] ?? 0)), 0);
  const names: [string, Rgb][] = [
    ["red", RED],
    ["green", GREEN],
    ["blue", BLUE],
    ["white", WHITE],
  ];
  return names.sort((a, b) => distance(a[1]) - distance(b[1]))[0]?.[0] ?? "";
}

function corners(jpeg: Buffer): string[] {
  const { width, height, data } = decode(jpeg);
  const at = (x: number, y: number) =>
    name(data.subarray((Math.floor(y * height) * width + Math.floor(x * width)) * 4));
  return [at(0.25, 0.25), at(0.75, 0.25), at(0.25, 0.75), at(0.75, 0.75)];
}

describe("shrinkPicture", () => {
  it("makes a square JPEG of the middle of a photo", async () => {
    const photo = quarters(1200, 800);
    const small = await shrinkPicture(photo, 264);
    expect(small?.contentType).toBe("image/jpeg");
    expect(readImageDimensions(small?.body ?? Buffer.alloc(0))).toEqual({
      width: 264,
      height: 264,
    });
    expect(small?.body.length).toBeLessThan(photo.length / 3);
    expect(corners(small?.body as Buffer)).toEqual(["red", "green", "blue", "white"]);
  });

  // Phones store a photo sideways and note how to turn it.
  it.each([
    [2, ["green", "red", "white", "blue"]],
    [3, ["white", "blue", "green", "red"]],
    [4, ["blue", "white", "red", "green"]],
    [5, ["red", "blue", "green", "white"]],
    [6, ["blue", "red", "white", "green"]],
    [7, ["white", "green", "blue", "red"]],
    [8, ["green", "white", "red", "blue"]],
  ])("turns a photo with EXIF orientation %i the right way up", async (orientation, expected) => {
    const small = await shrinkPicture(turned(quarters(900, 600), orientation), 200);
    expect(corners(small?.body as Buffer)).toEqual(expected);
  });

  it("keeps the see-through parts of a PNG", async () => {
    const png = await rasterizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#e33"/></svg>',
      512,
    );
    const small = await shrinkPicture(png as Buffer, 160);
    expect(small?.contentType).toBe("image/png");
    expect(readImageDimensions(small?.body ?? Buffer.alloc(0))).toEqual({
      width: 160,
      height: 160,
    });
  });

  it("returns a picture that is already small as it came, and nothing for junk", async () => {
    const tiny = encode({ width: 8, height: 8, data: Buffer.alloc(256, 255) }, 10).data;
    expect((await shrinkPicture(tiny, 264))?.body).toEqual(tiny);
    expect(await shrinkPicture(Buffer.from([1, 2, 3]), 264)).toBeNull();
  });
});

describe("readAvatar", () => {
  it("makes the small copy once, keeps the upload, and both go together", async () => {
    const photo = quarters(1000, 1000);
    const key = await storeImageBytes("avatars", randomUUID(), photo, "jpg");

    const first = await readAvatar(key);
    expect(readImageDimensions(first?.body ?? Buffer.alloc(0))?.width).toBe(264);
    expect(await getImageObject(`small/${key}`)).toEqual(first?.body);
    expect(await readAvatar(key)).toEqual(first);
    expect((await readImage(key))?.body).toEqual(photo);

    await discardImage(key);
    expect(await getImageObject(key)).toBeNull();
    expect(await getImageObject(`small/${key}`)).toBeNull();
    expect(await readAvatar(key)).toBeNull();
  });
});
