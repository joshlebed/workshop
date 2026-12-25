import { Image } from "expo-image";
import type { ImageStyle, StyleProp } from "react-native";

export interface StoredImageProps {
  /** An address whose picture never changes: the copy on the phone is used for good. */
  uri: string;
  style: StyleProp<ImageStyle>;
  onError: () => void;
  accessibilityLabel?: string;
  accessibilityIgnoresInvertColors?: boolean;
  testID?: string;
}

/**
 * A picture downloaded once and then drawn from the phone, with no request and
 * no wait on a slow connection. React Native's own `Image` asks the network
 * again whenever its small shared cache has let go of it.
 */
export function StoredImage({ uri, ...props }: StoredImageProps) {
  return (
    <Image
      source={uri}
      cachePolicy="memory-disk"
      // Never show the last person's picture while a reused row loads the next.
      recyclingKey={uri}
      {...props}
    />
  );
}

/** Downloads a picture to the phone ahead of time; false when it could not. */
export function storeImageOnPhone(uri: string): Promise<boolean> {
  return Image.prefetch(uri, "disk");
}
