import { POKES_V2_PUBLIC } from "@workshop/shared/constants";
import { isAdminUser } from "./admin.js";

/**
 * Pokes v2 is admin-only until `POKES_V2_PUBLIC` is flipped
 * (docs/highscore-pokes-v2.md, "The gate").
 */
export function pokesV2Enabled(user: { email: string | null }): boolean {
  return POKES_V2_PUBLIC || isAdminUser(user);
}
