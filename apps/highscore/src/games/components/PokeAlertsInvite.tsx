// The inbox's one invitation to turn on notifications: a quiet line above the
// rows on a visit that found a new poke or challenge. Sending never needs
// notifications, so nothing else in the app asks for them on behalf of pokes.
// When it may show, and why it never nags, is in `lib/pokeAlertsInvite.ts`
// (tested). The system dialog only ever follows a tap on "Turn on"; nothing
// here opens Settings or touches the daily reminder.
//
// The flag is written twice, when the card is seen and when it is answered,
// as two requests nothing puts in order. The server keeps an answer against a
// "seen" that arrives after it and never lowers the count
// (`@workshop/shared/userFlags`), so neither write waits for the other here.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@workshop/api-client/queryKeys";
import { USER_FLAG_KEYS } from "@workshop/shared/constants";
import type { UserFlagsResponse } from "@workshop/shared/games";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { fetchNotificationPrefs } from "../../api/notifications";
import { fetchUserFlags, putUserFlag } from "../../api/release";
import { reportPushPrompt } from "../../api/telemetry";
import { useAuth } from "../../hooks/useAuth";
import {
  noteNotificationAskShown,
  notificationAskShownThisSession,
} from "../../lib/notificationAsks";
import {
  getPermissionStatus,
  isPushSupported,
  type PushPermissionStatus,
} from "../../lib/pushNotifications";
import { ensurePushRegistered } from "../../lib/pushRegistration";
import { Button, IconButton, PixelIcon, Text, tokens, useToast } from "../../theme";
import {
  flagsReadForVisit,
  POKE_ALERTS_INVITE_COPY,
  type PokeAlertsInviteChoice,
  pokeAlertsInviteAnswered,
  pokeAlertsInviteDue,
  pokeAlertsInviteSeen,
} from "../lib/pokeAlertsInvite";

const FLAG = USER_FLAG_KEYS.pokeAlertsInvite;

interface Props {
  /** This visit's first read found a poke or challenge the player had not seen. */
  unseenNudge: boolean;
}

export function PokeAlertsInvite({ unseenNudge }: Props) {
  const { token, user, status, impersonation } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  // Nothing below runs (no permission read, no request) unless the card could show.
  const candidate =
    unseenNudge && status === "signed-in" && !!token && !impersonation && isPushSupported();

  const [permission, setPermission] = useState<PushPermissionStatus | null>(null);
  useEffect(() => {
    if (!candidate) return;
    let live = true;
    void getPermissionStatus()
      .then((p) => {
        if (live) setPermission(p);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [candidate]);

  const asking = candidate && permission === "undetermined";
  // Read again for every visit that could show the card (`staleTime: 0`), and
  // decided only from that read: another device may have answered since this
  // one last looked.
  const flagsQuery = useQuery({
    queryKey: queryKeys.users.flags,
    queryFn: () => fetchUserFlags(token),
    enabled: asking,
    staleTime: 0,
  });
  const prefsQuery = useQuery({
    queryKey: queryKeys.users.notificationPrefs,
    queryFn: () => fetchNotificationPrefs(token),
    enabled: asking,
  });
  const flags = flagsReadForVisit(flagsQuery);
  const pokesEnabled = prefsQuery.data ? (prefsQuery.data.pokesEnabled ?? null) : undefined;

  // Decided once per visit: seeing it writes the seen count, which must not
  // take the card away again while it is on screen.
  const [phase, setPhase] = useState<"waiting" | "shown" | "done">("waiting");
  const answered = useRef(false);

  const writeFlag = useCallback(
    (value: Record<string, unknown>) => {
      queryClient.setQueryData<UserFlagsResponse>(queryKeys.users.flags, (prev) => ({
        flags: { ...(prev?.flags ?? {}), [FLAG]: value },
      }));
      void putUserFlag(token, FLAG, value).catch(() => {});
    },
    [queryClient, token],
  );
  const currentFlag = () =>
    queryClient.getQueryData<UserFlagsResponse>(queryKeys.users.flags)?.flags[FLAG];

  useEffect(() => {
    if (phase !== "waiting") return;
    const due = pokeAlertsInviteDue({
      signedIn: status === "signed-in" && !!token,
      impersonating: !!impersonation,
      pushSupported: candidate,
      permission,
      pokesEnabled,
      flags,
      inviteFlag: flags?.[FLAG],
      playReminderFlag: flags?.[USER_FLAG_KEYS.playReminderPrompted],
      unseenNudge,
      otherAskThisSession: notificationAskShownThisSession(),
      now: new Date(),
    });
    if (!due) return;
    setPhase("shown");
    noteNotificationAskShown();
    writeFlag(pokeAlertsInviteSeen(flags?.[FLAG], new Date()));
    void reportPushPrompt(token, "shown", "inbox");
  }, [
    phase,
    status,
    token,
    impersonation,
    candidate,
    permission,
    pokesEnabled,
    flags,
    unseenNudge,
    writeFlag,
  ]);

  // Either answer takes the card away on the tap; no request is waited on.
  // False for a second tap that landed before the card was gone.
  const answer = (choice: PokeAlertsInviteChoice): boolean => {
    if (answered.current) return false;
    answered.current = true;
    setPhase("done");
    writeFlag(pokeAlertsInviteAnswered(currentFlag(), choice, new Date()));
    void reportPushPrompt(token, choice === "turn_on" ? "accepted" : "declined", "inbox");
    return true;
  };

  const onDismiss = () => {
    answer("dismissed");
  };

  // The tap is the consent: only now may iOS show its dialog.
  const onTurnOn = async () => {
    if (!token || !user || !answer("turn_on")) return;
    try {
      const result = await ensurePushRegistered(token, user.id, "inbox");
      if (result === "ready") {
        showToast({ message: POKE_ALERTS_INVITE_COPY.turnedOn, tone: "success" });
      } else if (result === "failed") {
        showToast({ message: POKE_ALERTS_INVITE_COPY.failed });
      }
      // Declined or left unanswered: their call. Say nothing; the
      // Notifications screen is the way back.
    } catch {
      showToast({ message: POKE_ALERTS_INVITE_COPY.failed });
    }
  };

  if (phase !== "shown") return null;
  return (
    <View style={styles.card} testID="poke-alerts-invite">
      <PixelIcon name="bell" size={16} color={tokens.text.secondary} />
      <Text variant="label" style={styles.title}>
        {POKE_ALERTS_INVITE_COPY.title}
      </Text>
      <Button
        label={POKE_ALERTS_INVITE_COPY.action}
        variant="secondary"
        onPress={() => void onTurnOn()}
        testID="poke-alerts-invite-turn-on"
        style={styles.action}
      />
      <IconButton
        accessibilityLabel={POKE_ALERTS_INVITE_COPY.dismissLabel}
        onPress={onDismiss}
        testID="poke-alerts-invite-dismiss"
        style={styles.dismiss}
      >
        <PixelIcon name="close" size={16} color={tokens.text.secondary} />
      </IconButton>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: tokens.space.sm,
    // As wide as the rows under it, whose rules reach past the body's padding.
    marginHorizontal: -tokens.space.sm,
    marginBottom: tokens.space.sm,
    paddingVertical: tokens.space.sm,
    paddingLeft: tokens.space.md,
    paddingRight: tokens.space.xs,
    borderWidth: tokens.bezel,
    borderColor: tokens.border.default,
    borderRadius: tokens.radius.md,
    backgroundColor: tokens.bg.surface,
  },
  title: { flex: 1, minWidth: 0 },
  action: { minHeight: 40, paddingVertical: 8, paddingHorizontal: tokens.space.md },
  dismiss: { width: 32 },
});
