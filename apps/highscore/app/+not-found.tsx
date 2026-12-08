import { type Href, usePathname, useRouter } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { stashUnhandledLink } from "../src/lib/unhandledLink";
import { tokens } from "../src/theme";

/**
 * A path this build has no screen for. Go home and let `AuthGate` offer the
 * website instead (`useUnhandledLinkNotice`), rather than strand the player on
 * expo-router's "Unmatched Route" page.
 */
export default function NotFound() {
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    stashUnhandledLink(pathname);
    router.replace("/" as Href);
  }, [pathname, router]);
  return <View style={{ flex: 1, backgroundColor: tokens.bg.canvas }} />;
}
