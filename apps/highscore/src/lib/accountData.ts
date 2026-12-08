// What one account leaves on the device that the next account in the same
// app session must not read. Signing out used to keep every cached query, so
// the next sign-in, without a relaunch, rendered the previous account's games,
// boards, inbox and `user_flags` until something refetched (seen in the pokes
// v2 end-to-end pass: another account's home after a switch, and the launch
// prompt skipped because the old account's flag was still cached).
//
// `forgetAccountData` is the one place that knows the list, and every way out
// of an account calls it: sign-out, account deletion, and a refresh the
// server refused (useAuth.tsx). The device-side pieces are passed in so this
// stays testable without the modules that own them.

import type { QueryClient } from "@tanstack/react-query";
import { PENDING_LINK_STASH_KEYS } from "../games/lib/inviteStash";

export interface AccountDeviceState {
  /** The device cache (recognizers): `clearStoredRecognizers`. */
  clearDeviceCaches: () => void;
  /** The play-then-paste pending play: `forgetPendingPlay`. */
  forgetPendingPlay: () => void;
  /** The pokes v2 launch prompt's session notes and hold: `resetLaunchPromptSession`. */
  resetLaunchPromptSession: () => void;
  /** Storage removal for the pending-link stashes (`@workshop/api-client/storage`). */
  removeItem: (key: string) => Promise<void>;
}

export async function forgetAccountData(
  queryClient: Pick<QueryClient, "clear">,
  device: AccountDeviceState,
): Promise<void> {
  queryClient.clear();
  // Each step on its own: one failing must not leave the others behind.
  const steps = [
    device.clearDeviceCaches,
    device.forgetPendingPlay,
    device.resetLaunchPromptSession,
  ];
  for (const step of steps) {
    try {
      step();
    } catch {
      /* best effort */
    }
  }
  await Promise.all(
    PENDING_LINK_STASH_KEYS.map((key) =>
      Promise.resolve()
        .then(() => device.removeItem(key))
        .catch(() => {}),
    ),
  );
}
