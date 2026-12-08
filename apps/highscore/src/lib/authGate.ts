// What AuthGate (app/_layout.tsx) does for a signed-in account that is on an
// auth screen. Pure so the rule is tested.

/**
 * - `resolve`: first arrival on sign-in or the display-name step after signing
 *   in: go where the pending link (or home) says.
 * - `home`: back on one of those screens after that was already done. It is a
 *   stale entry left lower in the stack (a link opened while the sign-in
 *   screen showed keeps it there), reached with Back from the game detail at
 *   the end of a link's new-account flow. A signed-in account never sees it.
 * - `none`: anywhere else.
 */
export function signedInAuthScreenAction(input: {
  onAuthScreen: boolean;
  alreadyResolved: boolean;
  /**
   * A share from the iOS share sheet was routed while this auth screen was up.
   * Its `router.replace` lands a render later, so the gate must not send the
   * account home in between: that redirect would arrive last and drop the share.
   */
  shareRouted?: boolean;
}): "resolve" | "home" | "none" {
  if (!input.onAuthScreen) return "none";
  if (!input.alreadyResolved) return "resolve";
  return input.shareRouted ? "none" : "home";
}
