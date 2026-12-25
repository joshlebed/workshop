import { Image } from "react-native";
import type { StoredImageProps } from "./impl";

/** The browser keeps pictures itself, following the server's `Cache-Control`. */
export function StoredImage({ uri, ...props }: StoredImageProps) {
  return <Image source={{ uri }} {...props} />;
}

export function storeImageOnPhone(_uri: string): Promise<boolean> {
  return Promise.resolve(false);
}
