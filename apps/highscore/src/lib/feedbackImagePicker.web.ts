// Pick images to attach to feedback (web). A browser can resize, so every
// picked file is drawn onto a canvas at most `MAX_EDGE` pixels on its long
// side and exported as a JPEG: small uploads, and no metadata leaves the
// device at all.

import { FEEDBACK_IMAGE_MAX_BYTES } from "@workshop/shared/feedback";
import * as ImagePicker from "expo-image-picker";
import type { PickedFeedbackImage, PickedFeedbackImages } from "./feedbackImagePicker";

const MAX_EDGE = 2000;
const JPEG_QUALITY = 0.85;

async function toJpegDataUrl(uri: string): Promise<string | null> {
  try {
    const img = new Image();
    img.src = uri;
    await img.decode();
    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    // JPEG has no transparency: a see-through screenshot gets a dark ground.
    context.fillStyle = "#121216";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  } catch {
    return null;
  }
}

/** Open the browser's file picker for up to `limit` images. Empty when cancelled. */
export async function pickFeedbackImages(limit: number): Promise<PickedFeedbackImages> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
  });
  const picked: PickedFeedbackImages = { images: [], tooLarge: 0 };
  if (result.canceled) return picked;
  for (const asset of result.assets.slice(0, limit)) {
    const dataUrl = await toJpegDataUrl(asset.uri);
    if (!dataUrl) continue;
    const bytes = ((dataUrl.length - dataUrl.indexOf(",") - 1) * 3) / 4;
    if (bytes > FEEDBACK_IMAGE_MAX_BYTES) {
      picked.tooLarge += 1;
      continue;
    }
    const image: PickedFeedbackImage = { dataUrl, previewUri: dataUrl };
    picked.images.push(image);
  }
  return picked;
}
