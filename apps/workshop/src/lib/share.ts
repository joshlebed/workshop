import { Platform } from "react-native";

const PROD_WEB_BASE_URL = "https://workshop-a2v.pages.dev";

function readShareBase(): string {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    return `${window.location.protocol}//${window.location.host}`;
  }
  const fromEnv = process.env.EXPO_PUBLIC_WEB_URL;
  if (fromEnv && fromEnv.length > 0) return fromEnv.replace(/\/$/, "");
  return PROD_WEB_BASE_URL;
}

/**
 * Build the short, copyable share URL for a list. Each list has exactly one
 * slug (rotatable from settings); this is the URL we put in iMessage / Slack /
 * email and that the OG pipeline renders thumbnails for. iOS Universal Links
 * routes `/l/*` into the app for installed users; non-members hit the public
 * landing (`ListPublicLanding`).
 */
export function buildListShareUrl(shareSlug: string): string {
  return `${readShareBase()}/l/${encodeURIComponent(shareSlug)}`;
}

export { shareOrCopyLink } from "@workshop/ui/share";
