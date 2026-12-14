import * as ImagePicker from "expo-image-picker";
import { pickerOptions, prepareUpload } from "./uploadImage";

interface PickedFeedbackImages {
  images: { dataUrl: string; previewUri: string }[];
  tooLarge: number;
  unreadable: number;
}

// Use the system picker without requesting access to the entire library.
export async function pickFeedbackImages(
  limit: number,
  files?: File[],
): Promise<PickedFeedbackImages> {
  // For web paste/drop create only the URLs we will process. prepareUpload
  // releases each one even if the browser cannot decode the file.
  const result = files
    ? {
        canceled: false,
        assets: files
          .slice(0, limit)
          .map((file) => ({ uri: URL.createObjectURL(file), width: 0, height: 0 })),
      }
    : await ImagePicker.launchImageLibraryAsync({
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
