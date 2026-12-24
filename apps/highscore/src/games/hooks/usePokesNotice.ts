// The Games home notice that pokes and challenges no longer need
// notifications: whether to show it and how closing it sticks. Rules and copy
// are in `lib/pokesNotice.ts` (tested); this wires them to the account, the
// device's read-only permission check and `GET /v1/me/pokes-notice`.
//
// Nothing here asks for the permission, opens Settings or sits on a send
// path. The server is asked only by a device whose notifications are off, so
// the website and anyone with notifications on never make the request.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PokesNoticeResponse } from "@workshop/shared";
import { USER_FLAG_KEYS } from "@workshop/shared/constants";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { fetchPokesNotice } from "../../api/notifications";
import { putUserFlag } from "../../api/release";
import { useAuth } from "../../hooks/useAuth";
import { useOnForeground } from "../../hooks/useOnForeground";
import { deviceCacheGet, deviceCacheSet } from "../../lib/deviceCache";
import {
  getPermissionStatus,
  isPushSupported,
  type PushPermissionStatus,
} from "../../lib/pushNotifications";
import {
  POKES_NOTICE_DISMISSED_KEY,
  type PokesNoticeAnswer,
  pokesNoticeAsksServer,
  pokesNoticeCandidate,
  pokesNoticeDismissedValue,
  pokesNoticeHoldsOthers,
  pokesNoticeQueryKey,
  pokesNoticeShown,
  pokesNoticeState,
  readPokesNoticeDismissal,
  serializePokesNoticeDismissal,
} from "../lib/pokesNotice";

// One dismissal for every mounted home. The website keeps a covered screen
// mounted, so there can be two homes at once (one under a post's landing): a
// close on either takes the notice off both and holds the other announcements
// back on both, until the app is next opened.
const listeners = new Set<() => void>();
let writes = 0;
let closedFor: string | null = null;
let sending = false;
function noteWrite(): void {
  writes += 1;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const readWrites = () => writes;

interface PokesNoticeView {
  /** Draw the notice. */
  show: boolean;
  /** Keep the home's other announcements back (`pokesNoticeHoldsOthers`). */
  holdOthers: boolean;
  dismiss: () => void;
}

export function usePokesNotice(): PokesNoticeView {
  const { token, user, status, impersonation } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;
  const signedIn = status === "signed-in" && !!token && !!userId;
  const impersonating = impersonation !== null;

  // This device's dismissal, read synchronously so a closed notice is never
  // drawn again, not even for a frame after a relaunch.
  const writesSeen = useSyncExternalStore(subscribe, readWrites, readWrites);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a write re-reads the device cache
  const dismissal = useMemo(
    () => readPokesNoticeDismissal(deviceCacheGet(POKES_NOTICE_DISMISSED_KEY), userId),
    [userId, writesSeen],
  );

  const device = {
    supported: isPushSupported(),
    signedIn,
    impersonating,
    dismissedHere: dismissal !== null,
  };
  const candidate = pokesNoticeCandidate(device);

  // Read-only: `getPermissionStatus` never shows the iOS dialog. Kept per
  // account, and kept while it is read again, so nothing flickers.
  const [read, setRead] = useState<{ userId: string; status: PushPermissionStatus } | null>(null);
  const readPermission = useCallback(() => {
    if (!candidate || !userId) return;
    void getPermissionStatus()
      .catch(() => "unsupported" as const)
      .then((next) => setRead({ userId, status: next }));
  }, [candidate, userId]);
  // On arrival and every return to the home (the inbox card and Notifications
  // can both change the answer), and when the app comes back from Settings.
  useFocusEffect(readPermission);
  useOnForeground(readPermission, candidate);
  const permission = read && read.userId === userId ? read.status : null;

  const asks = pokesNoticeAsksServer({ ...device, permission });
  const query = useQuery({
    queryKey: pokesNoticeQueryKey(userId),
    queryFn: () => fetchPokesNotice(token),
    enabled: asks,
    staleTime: 5 * 60_000,
    // A failure hides the notice until the next launch; it is never worth a wait.
    retry: false,
  });
  const answer: PokesNoticeAnswer = query.isSuccess
    ? { status: "success", show: pokesNoticeShown(query.data) }
    : query.isError
      ? { status: "error" }
      : { status: "pending" };

  // The account-wide half of a dismissal. Sent again on a later visit if it
  // did not arrive (no connection, the app closed first).
  const store = useCallback(
    async (forUserId: string, dismissedAt: string) => {
      if (sending) return;
      sending = true;
      try {
        await putUserFlag(
          token,
          USER_FLAG_KEYS.pokesNotice,
          pokesNoticeDismissedValue(new Date(dismissedAt)),
        );
        // Still this account's dismissal: an account switch clears the key.
        if (readPokesNoticeDismissal(deviceCacheGet(POKES_NOTICE_DISMISSED_KEY), forUserId)) {
          deviceCacheSet(
            POKES_NOTICE_DISMISSED_KEY,
            serializePokesNoticeDismissal({ userId: forUserId, dismissedAt, stored: true }),
          );
          noteWrite();
        }
        // What the server now answers for this account.
        queryClient.setQueryData<PokesNoticeResponse>(pokesNoticeQueryKey(forUserId), {
          show: false,
        });
      } catch {
        // Kept on the device as not stored; the next visit sends it again.
      } finally {
        sending = false;
      }
    },
    [token, queryClient],
  );

  const unsent = signedIn && !impersonating && dismissal && !dismissal.stored ? dismissal : null;
  const resend = useCallback(() => {
    if (unsent) void store(unsent.userId, unsent.dismissedAt);
  }, [unsent, store]);
  useEffect(resend, [resend]);
  useOnForeground(resend, unsent !== null);

  const dismiss = useCallback(() => {
    if (!signedIn || impersonating || !userId) return;
    closedFor = userId;
    const dismissedAt = new Date().toISOString();
    deviceCacheSet(
      POKES_NOTICE_DISMISSED_KEY,
      serializePokesNoticeDismissal({ userId, dismissedAt, stored: false }),
    );
    noteWrite();
    void store(userId, dismissedAt);
  }, [signedIn, impersonating, userId, store]);

  const state = pokesNoticeState({ ...device, permission, answer });
  return {
    show: state === "show",
    holdOthers: pokesNoticeHoldsOthers(state, closedFor !== null && closedFor === userId),
    dismiss,
  };
}
