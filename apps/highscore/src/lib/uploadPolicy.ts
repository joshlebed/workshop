import { AVATAR_MAX_CHARS } from "@workshop/shared/constants";
import { FEEDBACK_IMAGE_MAX_BYTES } from "@workshop/shared/feedback";

export const uploadPolicy = {
  avatar: { edge: 512, quality: 0.88 },
  feedback: { edge: 2000, quality: 0.85 },
};
export type UploadKind = keyof typeof uploadPolicy;

export function fitsUpload(kind: UploadKind, dataUrl: string): boolean {
  if (kind === "avatar") return dataUrl.length <= AVATAR_MAX_CHARS;
  const chars = dataUrl.length - dataUrl.indexOf(",") - 1;
  const padding = dataUrl.endsWith("==") ? 2 : dataUrl.endsWith("=") ? 1 : 0;
  return (chars * 3) / 4 - padding <= FEEDBACK_IMAGE_MAX_BYTES;
}

// Retry from the same resized pixels so quality loss doesn't compound.
export async function encodeJpeg(
  kind: UploadKind,
  encode: (quality: number) => Promise<string>,
): Promise<string | null> {
  const prefix = "data:image/jpeg;base64,";
  for (const quality of [uploadPolicy[kind].quality, 0.7, 0.5]) {
    const url = await encode(quality);
    if (!url.startsWith(prefix) || url.length <= prefix.length) {
      throw new Error("Could not encode image");
    }
    if (fitsUpload(kind, url)) return url;
  }
  return null;
}
