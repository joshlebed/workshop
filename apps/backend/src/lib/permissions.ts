// List permissions. One file owns the capability matrix; handlers ask for the
// capability they exercise.
//
//   - The owner is responsible for the list's shape: details, features, item
//     kind, sources, invites, members, ownership and deletion (`OWNER_ONLY`).
//   - A member works inside that shape: view, add, edit, reorder and complete
//     items, sync a source, duplicate the list.
//   - A non-member never gets here: `requireListMember` answers 404 first, so
//     the list's existence isn't revealed.
//
// Denial is 403 `permission_denied` with `{ capability, role }`. It is separate
// from a feature being off, which is 409 `module_disabled` (`moduleGate.ts`).
// For a new operation, add a capability and decide whether it is owner-only.

import type { MemberRole } from "@workshop/shared";
import type { Context } from "hono";
import { err } from "./response.js";

type Capability =
  | "view"
  | "edit_items"
  | "vote"
  | "complete"
  | "score"
  | "sync_source"
  | "duplicate"
  | "edit_list_metadata" // name/emoji/color/description/cover
  | "edit_modules"
  | "edit_item_kind"
  | "edit_sources"
  | "invite"
  | "remove_member"
  | "transfer_ownership"
  | "archive_list";

const OWNER_ONLY: ReadonlySet<Capability> = new Set<Capability>([
  "edit_list_metadata",
  "edit_modules",
  "edit_item_kind",
  "edit_sources",
  "invite",
  "remove_member",
  "transfer_ownership",
  "archive_list",
]);

function isCapabilityAllowed(role: MemberRole | null, capability: Capability): boolean {
  if (role === "owner") return true;
  if (role === "member") return !OWNER_ONLY.has(capability);
  // null role = not a member; everything denied (the caller should have run
  // requireListMember/requireItemMember already, which surfaces 404).
  return false;
}

/**
 * Returns null on success or a 403 Response to bubble up on denial. Callers
 * should `if (!ok) return ok` after the check.
 */
export function requireCapability(
  c: Context,
  role: MemberRole | null,
  capability: Capability,
): Response | null {
  if (isCapabilityAllowed(role, capability)) return null;
  return err(c, "FORBIDDEN", "permission_denied", {
    capability,
    role: role ?? null,
  });
}
