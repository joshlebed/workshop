import { POKES_V2_PUBLIC } from "@workshop/shared/constants";
import { useAuth } from "../hooks/useAuth";

/**
 * Pokes v2 is admin-only until `POKES_V2_PUBLIC` is flipped
 * (docs/highscore-pokes-v2.md, "The gate"). An impersonated account is
 * the account, so an admin impersonating a player sees what that player sees.
 */
export function usePokesV2(): boolean {
  const { user } = useAuth();
  return POKES_V2_PUBLIC || !!user?.isAdmin;
}
