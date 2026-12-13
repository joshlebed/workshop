import { AVATAR_MAX_CHARS } from "@workshop/shared/constants";
import * as ImagePicker from "expo-image-picker";
import type { PickedProfilePhoto } from "./profilePhoto";

// Expo's web picker ignores allowsEditing and quality. Draw the same center
// crop the circular avatar shows, without base64-encoding the full camera roll file.
export async function pickProfilePhoto(): Promise<PickedProfilePhoto | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"] });
  const asset = result.assets?.[0];
  if (!asset) return null;

  try {
    const image = new Image();
    image.src = asset.uri;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const side = Math.min(width, height);
    const size = Math.min(side, 512);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = "#121216";
    context.fillRect(0, 0, size, size);
    context.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
    if (!dataUrl.startsWith("data:image/jpeg;base64,") || dataUrl.length > AVATAR_MAX_CHARS) {
      throw new Error("Could not encode profile photo");
    }
    return { dataUrl };
  } finally {
    if (asset.uri.startsWith("blob:")) URL.revokeObjectURL(asset.uri);
  }
}
