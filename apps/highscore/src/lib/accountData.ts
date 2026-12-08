// What one account leaves on the device that the next account in the same
// app session must not read. Signing out used to keep every cached query, so
// the next sign-in, without a relaunch, rendered the previous account's games,
// boards, inbox and `user_flags` until something refetched (seen in the pokes
// v2 end-to-end pass: another account's home after a switch, and the launch
// prompt skipped because the old account's flag was still cached).

import type { QueryClient } from "@tanstack/react-query";

export function forgetAccountData(
  queryClient: Pick<QueryClient, "clear">,
  clearDeviceCaches: () => void,
): void {
  queryClient.clear();
  clearDeviceCaches();
}
