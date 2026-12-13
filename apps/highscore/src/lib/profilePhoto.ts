import * as ImagePicker from "expo-image-picker";
import { pickerOptions, prepareUpload } from "./uploadImage";

export async function pickProfilePhoto(): Promise<{ dataUrl: string } | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [1, 1],
    ...pickerOptions("avatar"),
  });
  const asset = result.assets?.[0];
  if (!asset) return null;
  const dataUrl = await prepareUpload("avatar", asset);
  if (!dataUrl) throw new Error("Photo too large");
  return { dataUrl };
}
