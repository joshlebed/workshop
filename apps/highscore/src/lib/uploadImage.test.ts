import { beforeEach, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  sizes: [] as { width: number; height: number }[],
  base64: "/9j/",
  manipulate: vi.fn(),
  crop: vi.fn(),
  resize: vi.fn(),
}));
vi.mock("expo-image-manipulator", () => ({
  ImageManipulator: {
    manipulate: (...args: unknown[]) => {
      native.manipulate(...args);
      return {
        crop: native.crop,
        resize: native.resize,
        release: () => {},
        renderAsync: async () => ({
          ...native.sizes.shift(),
          release: () => {},
          saveAsync: async () => ({ base64: native.base64 }),
        }),
      };
    },
  },
}));

import { prepareUpload } from "./uploadImage";

const photo = { uri: "file:///photo", width: 100, height: 100 };

beforeEach(() => {
  native.base64 = "/9j/";
  for (const fn of [native.manipulate, native.crop, native.resize]) fn.mockClear();
});

it("center-crops a rectangle the picker returned after a square crop", async () => {
  native.sizes = [
    { width: 1024, height: 800 },
    { width: 512, height: 512 },
  ];
  expect(await prepareUpload("avatar", photo)).toBe("data:image/jpeg;base64,/9j/");
  expect(native.crop).toHaveBeenCalledWith({ originX: 112, originY: 0, width: 800, height: 800 });
  expect(native.resize).toHaveBeenCalledWith({ width: 512, height: 512 });
});

it("bounds a feedback image without cropping it", async () => {
  native.sizes = [{ width: 2000, height: 1200 }];
  expect(await prepareUpload("feedback", photo)).toBe("data:image/jpeg;base64,/9j/");
  expect(native.manipulate).toHaveBeenCalledWith(photo.uri, { maxWidth: 2000, maxHeight: 2000 });
  expect(native.crop).not.toHaveBeenCalled();
});

it("blocks an image that is still too large after every retry", async () => {
  native.sizes = [{ width: 512, height: 512 }];
  native.base64 = "A".repeat(1_500_000);
  expect(await prepareUpload("avatar", photo)).toBeNull();
});
