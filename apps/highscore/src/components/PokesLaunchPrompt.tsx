// The pokes v2 launch prompt (docs/highscore-pokes-v2.md, "Push"): once per
// account, on the first focus of the Games home, a sheet that says what is new
// and, when iOS has not been asked, asks for push. Rules (who sees which
// variant, when it is skipped) are in `src/lib/pokesLaunchPrompt.ts`.
//
// Mounted by the home route (`app/(tabs)/index.tsx`), so it only ever opens
// over the Games home: a link or share flow lands elsewhere and the home never
// focuses under it. One self-opening thing at a time on the home:
//   - the share-sheet walkthrough's auto-open waits while this is due or was
//     shown during the current home focus (`useLaunchPromptHold`, read by
//     `useShareAnnouncement`), so it opens at a later focus;
//   - the post-score reminder pre-prompt is not offered in a session that
//     showed this, and this waits for a later launch once a score was posted
//     this session (`noteScorePosted`, `launchPromptShownThisSession`).

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@workshop/api-client/api";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { USER_FLAG_KEYS } from "@workshop/shared/constants";
import type { UserFlagsResponse } from "@workshop/shared/games";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";
import { fetchUserFlags, putUserFlag } from "../api/release";
import { reportPushPrompt } from "../api/telemetry";
import { useAuth } from "../hooks/useAuth";
import {
  dismissChoice,
  type LaunchPromptChoice,
  type LaunchPromptPlan,
  type LaunchPromptVariant,
  launchPromptFlagValue,
  launchPromptMayStart,
  launchPromptVariant,
  planLaunchPrompt,
} from "../lib/pokesLaunchPrompt";
import { usePokesV2 } from "../lib/pokesV2";
import { getPermissionStatus, isPushSupported } from "../lib/pushNotifications";
import { ensurePushRegistered } from "../lib/pushRegistration";
import { Button, Sheet, Text, tokens, useToast } from "../theme";

/** Let the home paint first, so the sheet reads as "here is what's new", not a launch wall. */
const SHOW_DELAY_MS = 600;

// --- Session state (per app launch) ------------------------------------------

const session = { scorePosted: false, launchShown: false };

/** Every post surface calls this (via `usePostedScoreNotice`). */
export function noteScorePosted(): void {
  session.scorePosted = true;
}

/** The launch prompt opened in this app session: skip the reminder pre-prompt. */
export function launchPromptShownThisSession(): boolean {
  return session.launchShown;
}

// Whether the launch prompt took the current home focus (shown or showing).
let heldThisFocus = false;
const holdListeners = new Set<() => void>();
function setHeld(next: boolean) {
  if (heldThisFocus === next) return;
  heldThisFocus = next;
  for (const l of holdListeners) l();
}
function subscribeHold(listener: () => void) {
  holdListeners.add(listener);
  return () => {
    holdListeners.delete(listener);
  };
}

// --- The plan -----------------------------------------------------------------

function useLaunchPlan(): { plan: LaunchPromptPlan; token: string | null } {
  const { token, user, status, impersonation } = useAuth();
  const pokesV2 = usePokesV2();
  const supported = isPushSupported();
  const eligible =
    pokesV2 &&
    Platform.OS === "ios" &&
    supported &&
    impersonation === null &&
    status === "signed-in" &&
    !!token;
  const flagsQuery = useQuery({
    queryKey: queryKeys.users.flags,
    queryFn: () => fetchUserFlags(token),
    enabled: eligible,
    staleTime: 5 * 60_000,
  });
  const plan = planLaunchPrompt({
    pokesV2: eligible,
    os: Platform.OS,
    pushSupported: supported,
    impersonating: impersonation !== null,
    flags: flagsQuery.data?.flags,
    accountCreatedAt: user?.createdAt,
    now: new Date(),
    scorePostedThisSession: session.scorePosted,
  });
  return { plan, token };
}

/**
 * True while the launch prompt is due or took the current home focus. The
 * share-sheet walkthrough does not open itself while this is true.
 */
export function useLaunchPromptHold(): boolean {
  const { plan } = useLaunchPlan();
  const held = useSyncExternalStore(
    subscribeHold,
    () => heldThisFocus,
    () => false,
  );
  return plan === "show" || held;
}

// --- The sheet ------------------------------------------------------------------

export function PokesLaunchPrompt() {
  const { user } = useAuth();
  const { plan, token } = useLaunchPlan();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [focused, setFocused] = useState(false);
  const focusedRef = useRef(false);
  // The account the prompt was started for this focus (null: not started).
  // Keyed by account, so signing out and into another account in the same
  // session starts it again for the new one.
  const startedRef = useRef<string | null>(null);
  const [visible, setVisible] = useState(false);
  const visibleRef = useRef(false);
  visibleRef.current = visible;
  const [variant, setVariant] = useState<LaunchPromptVariant>("ask");
  const choiceRef = useRef<LaunchPromptChoice | null>(null);

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      setFocused(true);
      return () => {
        focusedRef.current = false;
        setFocused(false);
        setHeld(false);
        // Something navigated away under the sheet (a notification tap): close
        // it without an answer; it opens again at a later home focus.
        if (visibleRef.current) {
          startedRef.current = null;
          setVisible(false);
        }
      };
    }, []),
  );

  const writeFlag = useCallback(
    (choice: LaunchPromptChoice) => {
      const value = launchPromptFlagValue(choice, new Date());
      queryClient.setQueryData<UserFlagsResponse>(queryKeys.users.flags, (prev) => ({
        flags: { ...(prev?.flags ?? {}), [USER_FLAG_KEYS.pokesLaunchPrompt]: value },
      }));
      void putUserFlag(token, USER_FLAG_KEYS.pokesLaunchPrompt, value).catch(() => {});
    },
    [queryClient, token],
  );

  useEffect(() => {
    const userId = user?.id ?? null;
    if (!launchPromptMayStart({ focused, startedFor: startedRef.current, userId })) return;
    if (plan === "skip") {
      startedRef.current = userId;
      writeFlag("skipped");
      return;
    }
    if (plan !== "show") return;
    startedRef.current = userId;
    setHeld(true);
    void (async () => {
      const permission = await getPermissionStatus().catch(() => "unsupported" as const);
      await new Promise((resolve) => setTimeout(resolve, SHOW_DELAY_MS));
      const next = launchPromptVariant(permission);
      if (!focusedRef.current || session.scorePosted || !next) {
        // Try again at a later focus (or never, once a score was posted).
        startedRef.current = null;
        return;
      }
      session.launchShown = true;
      choiceRef.current = null;
      setVariant(next);
      setVisible(true);
      if (next === "ask") void reportPushPrompt(token, "shown", "launch");
    })();
  }, [focused, plan, token, writeFlag, user?.id]);

  const answer = useCallback(
    (choice: LaunchPromptChoice) => {
      choiceRef.current = choice;
      setVisible(false);
      writeFlag(choice);
      if (variant === "ask") {
        void reportPushPrompt(token, choice === "turn_on" ? "accepted" : "declined", "launch");
      }
    },
    [token, variant, writeFlag],
  );

  // The iOS dialog (or the Settings app) waits for the Sheet's Modal to close.
  const onClosed = useCallback(() => {
    const choice = choiceRef.current;
    choiceRef.current = null;
    if (choice !== "turn_on" || !token || !user) return;
    if (variant === "settings") {
      void Linking.openSettings().catch(() => {});
      return;
    }
    void (async () => {
      try {
        // Registers the token only. The daily play reminder stays as it is.
        const result = await ensurePushRegistered(token, user.id, "launch");
        if (result === "ready") {
          showToast({ message: "Notifications on", tone: "success" });
        } else if (result === "denied") {
          showToast({ message: "Notifications are off for HighScore in Settings" });
        }
      } catch (e) {
        showToast({ message: errorMessage(e, "Couldn't turn on notifications"), tone: "danger" });
      }
    })();
  }, [showToast, token, user, variant]);

  return (
    <Sheet
      visible={visible}
      // A backdrop dismiss is an answer too: the prompt is once per account.
      onRequestClose={() => answer(dismissChoice(variant))}
      onClosed={onClosed}
      testID="pokes-launch-prompt"
    >
      <View style={styles.content}>
        <Text variant="heading" accessibilityRole="header">
          Now you can poke people and invite friends
        </Text>
        <View style={styles.lines}>
          <Text tone="secondary">Challenge a friend to a game, or send a link to someone new.</Text>
          <Text tone="secondary">Pokes and challenges wait for you in your inbox.</Text>
          {variant === "ask" ? (
            <Text tone="secondary">Turn on notifications to hear when one arrives.</Text>
          ) : variant === "settings" ? (
            <Text tone="secondary">
              Notifications are off for HighScore. Turn them on in Settings to hear when one
              arrives.
            </Text>
          ) : null}
        </View>
        {variant === "note" ? (
          <Button
            label="Got it"
            size="lg"
            onPress={() => answer("seen")}
            testID="pokes-launch-got-it"
          />
        ) : (
          <>
            <Button
              label={variant === "settings" ? "Open Settings" : "Turn on"}
              size="lg"
              onPress={() => answer("turn_on")}
              testID="pokes-launch-turn-on"
            />
            <Button
              label="Not now"
              variant="ghost"
              onPress={() => answer("not_now")}
              testID="pokes-launch-not-now"
            />
          </>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: tokens.space.md },
  lines: { gap: tokens.space.xs },
});
