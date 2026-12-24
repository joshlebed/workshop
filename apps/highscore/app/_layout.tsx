// First, so a crash in any module evaluated after it is recorded.
import "../src/lib/crashReport/install";
import { PressStart2P_400Regular } from "@expo-google-fonts/press-start-2p";
import {
  SpaceGrotesk_400Regular,
  SpaceGrotesk_500Medium,
  SpaceGrotesk_600SemiBold,
  SpaceGrotesk_700Bold,
} from "@expo-google-fonts/space-grotesk";
import { QueryClientProvider } from "@tanstack/react-query";
import { configureApiClient } from "@workshop/api-client/api";
import { stashSignupLanding } from "@workshop/api-client/signupAcquisition";
import { getItem } from "@workshop/api-client/storage";
import { modelId, modelName, osVersion } from "expo-device";
import { useFonts } from "expo-font";
import { type ErrorBoundaryProps, type Href, Stack, useRouter, useSegments } from "expo-router";
import { useShareIntent } from "expo-share-intent";
import { StatusBar } from "expo-status-bar";
import * as Updates from "expo-updates";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { reportShareIntent, type ShareIntentTelemetry } from "../src/api/telemetry";
import { PlayReminderPromptProvider } from "../src/components/PlayReminderPrompt";
import { UpdateRequiredScreen } from "../src/components/UpdateRequiredScreen";
import { FeedbackProvider } from "../src/feedback/FeedbackProvider";
import { gameRoute } from "../src/games/lib/gameRoute";
import {
  PENDING_CHALLENGE_LINK_TOKEN_KEY,
  PENDING_FRIEND_INVITE_TOKEN_KEY,
  PENDING_GAME_SHARE_TOKEN_KEY,
  pendingLinkRoute,
} from "../src/games/lib/inviteStash";
import { manageLibraryRoute } from "../src/games/lib/manageLibrary";
import { PLAYED_BEFORE_ROUTE } from "../src/games/lib/playedBefore";
import { type GamesRoutes, GamesRuntimeProvider } from "../src/games/runtime";
import { ScoreLandingProvider } from "../src/games/state/scoreLanding";
import { ViewDayProvider } from "../src/games/state/viewDay";
import { useAppReleaseNudge } from "../src/hooks/useAppRelease";
import { AuthProvider, useAuth } from "../src/hooks/useAuth";
import { useClearNotificationsOnForeground } from "../src/hooks/useNotificationClearing";
import { useUnhandledLinkNotice } from "../src/hooks/useUnhandledLinkNotice";
import { signedInAuthScreenAction } from "../src/lib/authGate";
import { flushCrashReports, markLaunchCompleted, recordRenderError } from "../src/lib/crashReport";
import { isPublicRoute } from "../src/lib/publicRoutes";
import { addResponseListener, notificationPath } from "../src/lib/pushNotifications";
import { registerPushTokenIfGranted } from "../src/lib/pushRegistration";
import { createQueryClient } from "../src/lib/query";
import { isSharePractice } from "../src/lib/shareOnboarding";
import { markSharePracticeReceived } from "../src/lib/sharePractice";
import { Button, Text, ToastProvider, tokens } from "../src/theme";

// Web: remember the very first page load's referrer / landing path / utm_* for
// signup attribution, before any redirect rewrites the URL (no-op on native and
// after the first visit). Sent with the next Apple/Google sign-in.
void stashSignupLanding();

configureApiClient({
  client: "highscore",
  device: Platform.OS === "ios" ? { modelName, modelId, osVersion } : undefined,
});
// Crash reports saved by an earlier launch (or this one's start) go out now,
// before anything else can fail.
void flushCrashReports();

function useApplyOtaUpdatesOnArrival() {
  const { isUpdatePending } = Updates.useUpdates();
  useEffect(() => {
    if (isUpdatePending) Updates.reloadAsync().catch(() => {});
  }, [isUpdatePending]);
}

const HIGHSCORE_GAMES_ROUTES: GamesRoutes = {
  root: "/",
  home: "/",
  signIn: "/sign-in",
  friends: "/friends",
  share: "/share",
  addGame: "/games/add",
  playedBefore: PLAYED_BEFORE_ROUTE,
  manageLibrary: manageLibraryRoute,
  game: gameRoute,
  friendProfile: (userId, via) =>
    `/friends/${encodeURIComponent(userId)}${via ? `?via=${encodeURIComponent(via)}` : ""}`,
  headToHead: (userId) => `/friends/${encodeURIComponent(userId)}/versus`,
};

function GamesRuntimeBridge({ children }: { children: ReactNode }) {
  const { token, user, status } = useAuth();
  const value = useMemo(
    () => ({
      token,
      user,
      status,
      appName: "HighScore",
      appScheme: "highscore",
      routes: HIGHSCORE_GAMES_ROUTES,
    }),
    [status, token, user],
  );
  return <GamesRuntimeProvider value={value}>{children}</GamesRuntimeProvider>;
}

/**
 * Routes an iOS share-sheet payload to `/share/pick-game` once there's a
 * session. Returns whether a payload is still pending so `AuthGate`'s
 * post-sign-in resolver can step aside — otherwise its async
 * `router.replace("/")` lands after this redirect and silently discards a
 * score shared while signed out.
 */
function useShareIntentRedirect(status: ReturnType<typeof useAuth>["status"]): boolean {
  const router = useRouter();
  const { token } = useAuth();
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent();
  // Dedupe telemetry to one report per distinct payload (the effect re-runs on
  // unrelated renders while the intent is pending).
  const lastReportedRef = useRef<string | null>(null);
  useEffect(() => {
    if (status !== "signed-in" || !hasShareIntent) return;

    const signature = `${shareIntent?.type ?? ""}|${shareIntent?.webUrl ?? ""}|${shareIntent?.text ?? ""}`;
    if (lastReportedRef.current !== signature) {
      lastReportedRef.current = signature;
      void reportShareIntent(buildShareIntentTelemetry(shareIntent, "layout-redirect"), token);
    }

    const params = new URLSearchParams();
    const webUrl = shareIntent?.webUrl?.trim();
    const text = shareIntent?.text?.trim();
    // The share-setup walkthrough's practice share coming back: confirm the
    // setup worked rather than offering to post it as a score.
    if (isSharePractice(text)) {
      markSharePracticeReceived();
      router.navigate("/share-setup?tested=1" as Href);
      resetShareIntent();
      return;
    }
    if (webUrl) params.set("url", webUrl);
    if (text) params.set("text", text);
    const query = params.toString();
    if (!query) return;
    // Marks the score write's provenance as the iOS share sheet — PickGame
    // sends `entrySource: "share_extension"` on the upsert when it sees this.
    params.set("via", "share-extension");
    router.replace(`/share/pick-game?${params.toString()}` as Href);
    resetShareIntent();
  }, [hasShareIntent, resetShareIntent, router, shareIntent, status, token]);
  return hasShareIntent;
}

type ShareIntentPayload = ReturnType<typeof useShareIntent>["shareIntent"];

// Snapshot the shape of what the native share extension handed us — capped
// previews only; the share text is the user's own game result.
function buildShareIntentTelemetry(
  shareIntent: ShareIntentPayload,
  source: string,
): ShareIntentTelemetry {
  const text = shareIntent?.text ?? null;
  const webUrl = shareIntent?.webUrl ?? null;
  const meta: unknown = shareIntent?.meta;
  const files: unknown = shareIntent?.files;
  return {
    source,
    type: shareIntent?.type ?? null,
    hasWebUrl: !!webUrl,
    webUrlLen: webUrl?.length ?? 0,
    hasText: !!text,
    textLen: text?.length ?? 0,
    textPreview: text ? text.slice(0, 240) : undefined,
    webUrlPreview: webUrl ? webUrl.slice(0, 240) : undefined,
    fileCount: Array.isArray(files) ? files.length : 0,
    metaKeys:
      meta && typeof meta === "object" ? Object.keys(meta as object).slice(0, 40) : undefined,
    runtimeVersion: Updates.runtimeVersion ?? null,
    updateId: Updates.updateId ?? null,
  };
}

/**
 * Daily-play reminders (no-ops on web and pre-1.2.0 binaries — see
 * `src/lib/pushNotifications.ts`): re-post an already-granted push token once
 * per launch, and route a tapped notification (`data.url`, `highscore:///`) —
 * including the one that cold-started the app. Waits for `signed-in` so the
 * Stack is mounted before navigating. Never while impersonating: the device's
 * token belongs to the real account.
 */
function usePushNotifications(status: ReturnType<typeof useAuth>["status"]) {
  const router = useRouter();
  const { token, user, impersonation } = useAuth();
  const userId = user?.id ?? null;
  useEffect(() => {
    if (status !== "signed-in" || !token || !userId || impersonation) return;
    void registerPushTokenIfGranted(token, userId);
  }, [status, token, userId, impersonation]);
  // Clear delivered pokes, reminders and finished challenges on every
  // foreground (launch and notification taps included).
  useClearNotificationsOnForeground(status === "signed-in" && !!token && impersonation === null);
  useEffect(() => {
    if (status !== "signed-in") return;
    return addResponseListener((url) => {
      router.navigate(notificationPath(url) as Href);
    });
  }, [status, router]);
}

function AuthGate() {
  const { status, refresh, user } = useAuth();
  const userCreatedAt = user?.createdAt ?? null;
  // The launch reached its first screen; a launch that never does is reported
  // next time (src/lib/crashReport).
  useEffect(() => {
    markLaunchCompleted();
  }, []);
  const shareIntentPending = useShareIntentRedirect(status);
  usePushNotifications(status);
  // Widen to `string[]` so index access typechecks without the typed-routes
  // augmentation (`.expo/types/router.d.ts`), which is gitignored and not
  // generated in CI. Group segments (`(tabs)`) are stripped so the route
  // checks below match URL-shaped paths.
  const rawSegments: string[] = useSegments();
  const segments = rawSegments.filter((segment) => !segment.startsWith("("));
  const router = useRouter();
  const postSignInResolvedRef = useRef(false);
  // Set while a share-sheet payload was routed from the auth screen the gate is
  // still standing on (the share redirect lands a render later).
  const shareRoutedRef = useRef(false);
  // `/support`, `/privacy` and `/terms` are published App Store URLs: they must render
  // for a signed-out visitor, and must survive an unreachable API. Everything
  // auth-shaped below — the redirects and the two interstitials — steps aside
  // for them.
  const onPublicRoute = isPublicRoute(segments);
  // A link with no screen in this build lands on home (`app/+not-found.tsx`);
  // the offer to open it in the browser waits for a signed-in home screen.
  useUnhandledLinkNotice(status === "signed-in" && segments.length === 0);

  useEffect(() => {
    if (status === "loading" || status === "unavailable") return;
    if (onPublicRoute) return;
    const first = segments[0];
    const onSignIn = first === "sign-in";
    const onOnboarding = first === "onboarding";
    const onFriendAccept = first === "friends" && segments[1] === "accept";
    const onGameShare = first === "g";
    // Challenge links (`/c/:token`) show a public preview to someone with no account.
    const onChallenge = first === "c";

    if (status !== "signed-in") postSignInResolvedRef.current = false;

    if (status === "signed-out") {
      if (!onSignIn && !onFriendAccept && !onGameShare && !onChallenge) {
        router.replace("/sign-in");
      }
      return;
    }
    if (status === "needs-display-name") {
      if (!onOnboarding) router.replace("/onboarding/display-name");
      return;
    }
    const onAuthScreen = onSignIn || onOnboarding;
    if (!onAuthScreen) shareRoutedRef.current = false;
    else if (shareIntentPending) shareRoutedRef.current = true;
    const action = signedInAuthScreenAction({
      onAuthScreen,
      alreadyResolved: postSignInResolvedRef.current,
      shareRouted: shareRoutedRef.current,
    });
    if (action === "none") return;
    if (action === "home") {
      router.replace("/");
      return;
    }
    postSignInResolvedRef.current = true;
    // A share payload is already being routed by `useShareIntentRedirect`
    // (same commit, declared first). Don't race it with a home redirect.
    if (shareIntentPending) return;
    void (async () => {
      const read = (key: string) => getItem(key).catch(() => null);
      const [friendInvite, challenge, gameShare] = await Promise.all([
        read(PENDING_FRIEND_INVITE_TOKEN_KEY),
        read(PENDING_CHALLENGE_LINK_TOKEN_KEY),
        read(PENDING_GAME_SHARE_TOKEN_KEY),
      ]);
      const route = pendingLinkRoute(
        { friendInvite, challenge, gameShare },
        { createdAt: userCreatedAt, now: Date.now() },
      );
      router.replace(route as Href);
    })();
  }, [status, segments, router, onPublicRoute, shareIntentPending, userCreatedAt]);

  // Operator-set minimum version (admin dashboard only): below it, nothing but
  // the store. Checked before the auth interstitials — the release read is
  // public, and an unsupported binary may not be able to sign in at all.
  // Public pages (App Store support / privacy / terms URLs) still render.
  const releaseNudge = useAppReleaseNudge();
  if (releaseNudge.kind === "required" && !onPublicRoute) {
    return <UpdateRequiredScreen storeUrl={releaseNudge.storeUrl} message={releaseNudge.message} />;
  }

  if (status === "loading" && !onPublicRoute) {
    return (
      <View style={centered}>
        <ActivityIndicator color={tokens.accent.default} />
      </View>
    );
  }

  if (status === "unavailable" && !onPublicRoute) {
    return (
      <SafeAreaView
        edges={["top", "bottom", "left", "right"]}
        style={{ flex: 1, backgroundColor: tokens.bg.canvas }}
      >
        <View style={{ ...centered, paddingHorizontal: tokens.space.xl }}>
          <View style={{ width: "100%", maxWidth: 340, gap: tokens.space.md }}>
            <Text variant="heading" style={{ textAlign: "center" }}>
              Can’t connect
            </Text>
            <Text tone="secondary" style={{ textAlign: "center" }}>
              Check your connection.
            </Text>
            <Button label="Try again" size="lg" onPress={() => void refresh()} />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={["top", "left", "right"]}
      style={{ flex: 1, backgroundColor: tokens.bg.canvas }}
    >
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: tokens.bg.canvas },
          gestureEnabled: true,
          fullScreenGestureEnabled: true,
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="games/add" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="games/manage" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="games/[id]" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="friends/index" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="friends/[userId]/index" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="friends/[userId]/versus" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="friends/accept/[token]" />
        <Stack.Screen name="g/[token]" />
        <Stack.Screen name="c/[token]" />
        <Stack.Screen name="share/index" />
        <Stack.Screen name="share/pick-game" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="profile" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="inbox" options={{ animation: "slide_from_right" }} />
        <Stack.Screen
          name="feedback"
          options={{ animation: "slide_from_right", statusBarStyle: "light" }}
        />
        <Stack.Screen name="settings/notifications" options={{ animation: "slide_from_right" }} />
        <Stack.Screen
          name="admin/index"
          options={{ animation: "slide_from_right", statusBarStyle: "light" }}
        />
        <Stack.Screen name="admin/analytics" />
        <Stack.Screen name="admin/graph" />
        <Stack.Screen name="share-setup" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="support" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="privacy" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="terms" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="onboarding/display-name" />
      </Stack>
    </SafeAreaView>
  );
}

const fontLoadingCanvas = { flex: 1, backgroundColor: tokens.bg.canvas } as const;

const centered = {
  flex: 1,
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: tokens.bg.canvas,
} as const;

/**
 * A render error anywhere under the root: recorded for the crash report and
 * shown as a way back instead of a blank screen.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const reported = useRef<unknown>(null);
  useEffect(() => {
    if (reported.current === error) return;
    reported.current = error;
    recordRenderError(error);
  }, [error]);
  // Same shape as AuthGate's "Can't connect" screen, minus SafeAreaView:
  // the boundary may sit above the providers.
  return (
    <View style={{ ...centered, paddingHorizontal: tokens.space.xl }}>
      <View style={{ width: "100%", maxWidth: 340, gap: tokens.space.md }}>
        <Text variant="heading" style={{ textAlign: "center" }}>
          Something went wrong
        </Text>
        <Text tone="secondary" style={{ textAlign: "center" }}>
          Try again, or close and reopen HighScore.
        </Text>
        <Button label="Try again" size="lg" onPress={() => void retry()} />
      </View>
    </View>
  );
}

export default function RootLayout() {
  useApplyOtaUpdatesOnArrival();
  const queryClient = useMemo(() => createQueryClient(), []);
  // HighScore is dark-only (DESIGN.md). Each Space Grotesk weight is its own
  // family so no faux bold is ever synthesised. Blocking on the fonts is a
  // brief dark canvas, not a blank app; render proceeds on a load error too
  // (the system face stands in).
  const [fontsLoaded, fontError] = useFonts({
    PressStart2P_400Regular,
    SpaceGrotesk_400Regular,
    SpaceGrotesk_500Medium,
    SpaceGrotesk_600SemiBold,
    SpaceGrotesk_700Bold,
  });
  if (!fontsLoaded && !fontError) return <View style={fontLoadingCanvas} />;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <SafeAreaProvider>
          <StatusBar style="light" />
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <PlayerToasts>
                <GamesRuntimeBridge>
                  <ViewDayProvider>
                    <ScoreLandingProvider>
                      <PlayReminderPromptProvider>
                        <FeedbackProvider>
                          <AuthGate />
                        </FeedbackProvider>
                      </PlayReminderPromptProvider>
                    </ScoreLandingProvider>
                  </ViewDayProvider>
                </GamesRuntimeBridge>
              </PlayerToasts>
            </AuthProvider>
          </QueryClientProvider>
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

function PlayerToasts({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return <ToastProvider userId={user?.id}>{children}</ToastProvider>;
}
