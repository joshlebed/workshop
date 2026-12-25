import { useState } from "react";
import {
  Image,
  type ImageStyle,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import { StoredImage } from "../lib/storedImage";
import { Text } from "./Text";
import { tokens } from "./tokens";
import { bodyType } from "./type";

export interface AvatarProps {
  /** Display name used to derive initials. Falls back to "?" when missing. */
  name: string | null;
  imageUrl?: string | null;
  size?: "sm" | "md" | "lg" | "xl";
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const SIZE: Record<NonNullable<AvatarProps["size"]>, number> = {
  sm: 24,
  md: 32,
  lg: 48,
  xl: 88,
};

const FONT_SIZE: Record<NonNullable<AvatarProps["size"]>, number> = {
  sm: 10,
  md: tokens.font.size.xs,
  lg: tokens.font.size.md,
  xl: 32,
};

// Deterministic per-name initial color, drawn only from spec neons. These are
// small identity glyphs, not CTAs/success/spotlight semantics — same carve-out
// as the product's emoji.
const PALETTE = [
  tokens.neon.pinkTint,
  tokens.neon.chartreuse,
  tokens.neon.yellow,
  tokens.status.warning,
  tokens.text.primary,
];

function initialsFor(name: string | null): string {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || parts[0]?.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

function colorFor(name: string | null): string {
  const seed = (name ?? "").split("").reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return PALETTE[seed % PALETTE.length] ?? tokens.text.primary;
}

/**
 * An address that names one picture for good, so the phone can keep it: the
 * content-hashed image route, or a player's picture at a given version. A
 * player's bare address can change picture, and a `data:` URL is not a download.
 */
function namesOnePicture(url: string): boolean {
  return /^https?:/.test(url) && (/\/v1\/images\//.test(url) || /\/avatar\?v=/.test(url));
}

/** Pixel-era avatar: a bare circle — no bezel. */
export function Avatar({ name, imageUrl, size = "md", style, testID }: AvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const dim = SIZE[size];
  const box: ViewStyle = { width: dim, height: dim };

  if (imageUrl && failedUrl !== imageUrl) {
    const picture = {
      testID,
      accessibilityLabel: name ? `${name}'s profile picture` : "Profile picture",
      onError: () => setFailedUrl(imageUrl),
      style: [styles.base, box, styles.image, style] as StyleProp<ImageStyle>,
    };
    return namesOnePicture(imageUrl) ? (
      <StoredImage uri={imageUrl} {...picture} />
    ) : (
      <Image source={{ uri: imageUrl }} {...picture} />
    );
  }

  return (
    <View testID={testID} style={[styles.base, box, style]}>
      <Text
        style={[
          styles.label,
          // The line box must follow the font size: `Text` defaults to the body
          // variant's 22px line, and iOS clips glyphs taller than the line box
          // (the xl avatar's 32px initials lost their top half).
          {
            fontSize: FONT_SIZE[size],
            lineHeight: Math.round(FONT_SIZE[size] * 1.25),
            color: colorFor(name),
          },
        ]}
      >
        {initialsFor(name)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.bg.raised,
    borderRadius: 999,
  },
  image: { backgroundColor: tokens.bg.surface },
  label: { ...bodyType("bold") },
});
