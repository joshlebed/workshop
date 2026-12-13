import { AVATAR_MAX_CHARS } from "@workshop/shared/constants";
import { FEEDBACK_IMAGE_MAX_BYTES } from "@workshop/shared/feedback";
import { describe, expect, it, vi } from "vitest";
import { encodeJpeg, fitsUpload } from "./uploadPolicy";

const prefix = "data:image/jpeg;base64,";
const jpeg = (bytes: number) => prefix + Buffer.alloc(bytes).toString("base64");

describe("upload size checks", () => {
  it("counts the whole avatar URL and the decoded feedback bytes", () => {
    expect(fitsUpload("avatar", prefix.padEnd(AVATAR_MAX_CHARS, "A"))).toBe(true);
    expect(fitsUpload("avatar", prefix.padEnd(AVATAR_MAX_CHARS + 1, "A"))).toBe(false);
    expect(fitsUpload("feedback", jpeg(FEEDBACK_IMAGE_MAX_BYTES))).toBe(true);
    expect(fitsUpload("feedback", jpeg(FEEDBACK_IMAGE_MAX_BYTES + 1))).toBe(false);
  });

  it("retries large images at lower quality and stops as soon as one fits", async () => {
    const encode = vi.fn().mockResolvedValueOnce(jpeg(3000001)).mockResolvedValue(jpeg(100));
    expect(await encodeJpeg("feedback", encode)).toBe(jpeg(100));
    expect(encode.mock.calls).toEqual([[0.85], [0.7]]);
  });

  it("gives up after three attempts without passing oversized data to the API", async () => {
    const encode = vi.fn().mockResolvedValue(jpeg(1500000));
    expect(await encodeJpeg("avatar", encode)).toBeNull();
    expect(encode.mock.calls).toEqual([[0.88], [0.7], [0.5]]);
  });
});
