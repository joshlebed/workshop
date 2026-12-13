import { requireOptionalNativeModule } from "expo";
import type { ImagePickerAsset } from "expo-image-picker";
import { encodeJpeg, fitsUpload, type UploadKind, uploadPolicy } from "./uploadPolicy";

// The 1.3.0 binary also receives this OTA. Never evaluate the package's
// requireNativeModule on a binary without ExpoImageManipulator.
const canResize = !!requireOptionalNativeModule("ExpoImageManipulator");

export function pickerOptions(kind: UploadKind) {
  return canResize
    ? { base64: false, quality: 1 }
    : { base64: true, quality: kind === "avatar" ? 0.5 : 0.4 };
}

export function mimeOfBase64(base64: string): string {
  return base64.startsWith("iVBORw0KGgo") ? "image/png" : "image/jpeg";
}

export async function prepareUpload(
  kind: UploadKind,
  asset: ImagePickerAsset,
): Promise<string | null> {
  if (!canResize) {
    if (!asset.base64) throw new Error("Missing image data");
    const url = `data:${mimeOfBase64(asset.base64)};base64,${asset.base64}`;
    return fitsUpload(kind, url) ? url : null;
  }

  const { ImageManipulator } =
    require("expo-image-manipulator") as typeof import("expo-image-manipulator");
  const { edge } = uploadPolicy[kind];
  // UIKit sometimes returns a rectangle even after confirming the square crop.
  // Allow room for a center crop while bounding the decoded bitmap.
  const bound = kind === "avatar" ? edge * 2 : edge;
  const context = ImageManipulator.manipulate(asset.uri, { maxWidth: bound, maxHeight: bound });
  try {
    let image = await context.renderAsync();
    if (kind === "avatar") {
      const { width, height } = image;
      const side = Math.min(width, height);
      if (width !== height || side > edge) {
        image.release();
        if (width !== height) {
          context.crop({
            originX: Math.floor((width - side) / 2),
            originY: Math.floor((height - side) / 2),
            width: side,
            height: side,
          });
        }
        if (side > edge) context.resize({ width: edge, height: edge });
        image = await context.renderAsync();
      }
    }
    try {
      return await encodeJpeg(kind, async (compress) => {
        const result = await image.saveAsync({ compress, base64: true });
        if (!result.base64) throw new Error("Missing JPEG data");
        return `data:image/jpeg;base64,${result.base64}`;
      });
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}
