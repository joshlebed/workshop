import type { ImagePickerAsset } from "expo-image-picker";
import { encodeJpeg, type UploadKind, uploadPolicy } from "./uploadPolicy";

// Expo web ignores allowsEditing and quality. Only encode the resized canvas.
export function pickerOptions(_kind: UploadKind) {
  return { base64: false };
}

export async function prepareUpload(
  kind: UploadKind,
  asset: ImagePickerAsset,
): Promise<string | null> {
  try {
    const image = new Image();
    image.src = asset.uri;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const side = Math.min(width, height);
    const w = kind === "avatar" ? side : width;
    const h = kind === "avatar" ? side : height;
    const scale = Math.min(1, uploadPolicy[kind].edge / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = "#121216";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(
      image,
      (width - w) / 2,
      (height - h) / 2,
      w,
      h,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return await encodeJpeg(kind, async (quality) => canvas.toDataURL("image/jpeg", quality));
  } finally {
    if (asset.uri.startsWith("blob:")) URL.revokeObjectURL(asset.uri);
  }
}
