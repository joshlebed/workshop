import * as ImagePicker from "expo-image-picker";
import { pickerOptions, prepareUpload } from "./uploadImage";

interface PickedFeedbackImages {
  images: { dataUrl: string; previewUri: string }[];
  tooLarge: number;
  unreadable: number;
}

// Use the system picker without requesting access to the entire library.
export async function pickFeedbackImages(limit: number): Promise<PickedFeedbackImages> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
    ...pickerOptions("feedback"),
  });
  const picked: PickedFeedbackImages = { images: [], tooLarge: 0, unreadable: 0 };
  if (result.canceled) return picked;
  for (const asset of result.assets.slice(0, limit)) {
    try {
      const dataUrl = await prepareUpload("feedback", asset);
      if (dataUrl) picked.images.push({ dataUrl, previewUri: dataUrl });
      else picked.tooLarge++;
    } catch {
      picked.unreadable++;
    }
  }
  return picked;
}
