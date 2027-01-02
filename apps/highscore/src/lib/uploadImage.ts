import { ImageManipulator } from "expo-image-manipulator";
import type { ImagePickerAsset } from "expo-image-picker";
import { encodeJpeg, type UploadKind, uploadPolicy } from "./uploadPolicy";

/** Full quality and no base64: `prepareUpload` resizes and compresses. */
export function pickerOptions(_kind: UploadKind) {
  return { base64: false, quality: 1 };
}

export async function prepareUpload(
  kind: UploadKind,
  asset: ImagePickerAsset,
): Promise<string | null> {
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
