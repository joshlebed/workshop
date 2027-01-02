// Module gate. `lists.modules` is the one source of truth for which features a
// list has. Turning a feature off hides its data and never deletes it, so while
// it is off:
//
//   - Reads of the list still work but leave out the feature's fields
//     (`stripModuleGatedItemFields`), so a client can't render hidden data.
//   - Endpoints that belong to the feature (complete and uncomplete for `todo`,
//     the Letterboxd match routes for `letterboxd`) answer 409 to reads and
//     writes: `{ error: "module_disabled", code: "CONFLICT", details: { code:
//     "<module>.disabled", module, message } }`. `message` says how to turn the
//     feature on.
//
// 409 because the list exists and the caller may use it, but its settings rule
// this out. A 404 would hide the reason and a 403 would read as a permission
// problem (that is `permissions.ts`). Clients hide the controls themselves;
// the gate is for stale caches, races and old app versions.

import { hasModule, type ModuleName } from "@workshop/shared/modules";
import type { Context } from "hono";
import { err } from "./response.js";

// Feature names as list settings shows them (`@workshop/shared/listKinds`).
const MESSAGES: Record<ModuleName, string> = {
  todo: "This list doesn't check things off. Turn it on in list settings to complete items.",
  // Retired: nothing gates on it any more (every list has one order).
  ranking: "Lists no longer have a separate ordered section.",
  leaderboard: "Game leaderboards now live in HighScore.",
  sources:
    "This list doesn't sync from anywhere. Connect one in list settings under “Synced from”.",
  letterboxd:
    "This list doesn't have Letterboxd match. Turn on “Letterboxd match” in list settings to sync watchlists and suggest films.",
};

/**
 * Returns null on success or a 409 Response to bubble up if `module` is not
 * enabled on the list. Callers should `if (gate) return gate;` after.
 */
export function requireModule(
  c: Context,
  modules: readonly string[],
  module: ModuleName,
): Response | null {
  if (hasModule(modules, module)) return null;
  return err(
    c,
    "CONFLICT",
    "module_disabled",
    {
      code: `${module}.disabled`,
      module,
      message: MESSAGES[module],
    },
    409,
  );
}

/**
 * Strip module-gated fields from a serialized item so clients never see
 * preserved-but-hidden data. The list's `modules` array remains the single
 * source of truth for visibility.
 */
export function stripModuleGatedItemFields<
  T extends {
    completed?: boolean;
    completedAt?: string | null;
    completedBy?: string | null;
  },
>(item: T, modules: readonly string[]): T {
  const next = { ...item };
  if (!hasModule(modules, "todo")) {
    delete next.completed;
    delete next.completedAt;
    delete next.completedBy;
  }
  return next;
}
