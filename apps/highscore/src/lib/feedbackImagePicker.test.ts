import { describe, expect, it, vi } from "vitest";

vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));

import { mimeOfBase64, pickerOptions, prepareUpload } from "./uploadImage";

describe("mimeOfBase64", () => {
  it("labels by the bytes, so iOS's JPEG-encoded screenshot is not called a PNG", () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
    expect(mimeOfBase64(jpeg)).toBe("image/jpeg");
    expect(mimeOfBase64(png)).toBe("image/png");
  });
});

it("keeps the picker usable on 1.3.0 and blocks oversized uploads before saving", async () => {
  const photo = { uri: "file:///photo", width: 100, height: 100, base64: "/9j/" };
  expect(pickerOptions("avatar").base64).toBe(true);
  expect(await prepareUpload("avatar", photo)).toBe("data:image/jpeg;base64,/9j/");
  expect(await prepareUpload("avatar", { ...photo, base64: "A".repeat(1500000) })).toBeNull();
});
