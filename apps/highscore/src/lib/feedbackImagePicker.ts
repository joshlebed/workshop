// Pick images to attach to feedback (native). `feedbackImagePicker.web.ts` is
// the web variant; both return base64 `data:` URLs ready for
// `POST /v1/feedback/images`.
//
// No permission is asked for: the system picker hands back only what the
// person picks. (Asking would also show the photo-library purpose string,
// which describes profile pictures; see CLAUDE.md "Photo-library purpose
// string".) There is no way to resize on the device without a native module
// this binary does not have, so photos are re-encoded at a low JPEG quality
// and anything still over the upload cap is reported, not sent.

import { FEEDBACK_IMAGE_MAX_BYTES } from "@workshop/shared/feedback";
import * as ImagePicker from "expo-image-picker";

export interface PickedFeedbackImage {
  /** `data:image/…;base64,…`, ready to upload. */
  dataUrl: string;
  /** Something an `<Image>` can show at once, before the upload finishes. */
  previewUri: string;
}

export interface PickedFeedbackImages {
  images: PickedFeedbackImage[];
  /** How many picked images were left out for being over the size cap. */
  tooLarge: number;
}

/**
 * The upload's type, read from its bytes. Not `asset.mimeType` or the file
 * name: on iOS the picker always encodes `base64` as JPEG, while `mimeType`
 * still names the source file (`image/png` for a screenshot).
 */
export function mimeOfBase64(base64: string): string {
  return base64.startsWith("iVBORw0KGgo") ? "image/png" : "image/jpeg";
}

/** Open the system picker for up to `limit` images. Empty when cancelled. */
export async function pickFeedbackImages(limit: number): Promise<PickedFeedbackImages> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
    quality: 0.4,
    base64: true,
    exif: false,
  });
  const picked: PickedFeedbackImages = { images: [], tooLarge: 0 };
  if (result.canceled) return picked;
  for (const asset of result.assets.slice(0, limit)) {
    if (!asset.base64) continue;
    if ((asset.base64.length * 3) / 4 > FEEDBACK_IMAGE_MAX_BYTES) {
      picked.tooLarge += 1;
      continue;
    }
    picked.images.push({
      dataUrl: `data:${mimeOfBase64(asset.base64)};base64,${asset.base64}`,
      previewUri: asset.uri,
    });
  }
  return picked;
}
