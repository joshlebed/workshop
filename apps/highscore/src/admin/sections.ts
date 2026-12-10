// The admin dashboard's map: every destination, its group, and the order
// they are offered in. One registry feeds the sidebar (wide screens), the
// menu on the dashboard's home (phones) and the `?tab=` URL parsing, so a new
// tool is one entry here plus its panel in `screens/Admin.tsx`.
//
// Order is by how often the operator opens a thing, not by when it was built:
// Today and Feedback sit above the groups because they are the daily stops.

export type AdminSection =
  | "today"
  | "feedback"
  | "overview"
  | "activation"
  | "playtime"
  | "health"
  | "users"
  | "impersonate"
  | "messages"
  | "push"
  | "release";

export interface AdminSectionInfo {
  key: AdminSection;
  /** Sidebar and menu label; also the page title. */
  label: string;
  /** One line under the label in the phone menu: what is in there. */
  summary: string;
}

export interface AdminSectionGroup {
  /** Null for the ungrouped daily stops at the top. */
  label: string | null;
  sections: AdminSectionInfo[];
}

export const ADMIN_GROUPS: AdminSectionGroup[] = [
  {
    label: null,
    sections: [
      { key: "today", label: "Today", summary: "What needs you, and how today is going" },
      { key: "feedback", label: "Feedback", summary: "What players wrote, for triage" },
    ],
  },
  {
    label: "Metrics",
    sections: [
      { key: "overview", label: "Activity", summary: "Active players, scores, sign-ups" },
      { key: "activation", label: "Activation", summary: "First-day milestones, push opt-in" },
      { key: "playtime", label: "Play time", summary: "Estimated time per player per day" },
      { key: "health", label: "API & versions", summary: "Requests, errors, versions in use" },
    ],
  },
  {
    label: "People",
    sections: [
      { key: "users", label: "Users", summary: "Friend graph and the full user list" },
      { key: "impersonate", label: "Impersonate", summary: "Sign in as a player" },
    ],
  },
  {
    label: "Send to players",
    sections: [
      { key: "messages", label: "Messages", summary: "Write to one player; read their answers" },
      { key: "push", label: "Push", summary: "Write a notification by hand" },
      { key: "release", label: "App update", summary: "The App Store update nudge" },
    ],
  },
];

const SECTIONS = ADMIN_GROUPS.flatMap((g) => g.sections);

// Links written before the reorganisation keep working: Tools held
// impersonation first, so that is where it lands.
const ALIASES: Record<string, AdminSection> = { tools: "impersonate" };

/** The section a `?tab=` value names. Absent or unknown lands on Today. */
export function resolveAdminSection(tab: unknown): AdminSection {
  if (typeof tab !== "string") return "today";
  const direct = SECTIONS.find((s) => s.key === tab);
  return direct?.key ?? ALIASES[tab] ?? "today";
}

export function adminSectionInfo(key: AdminSection): AdminSectionInfo {
  const found = SECTIONS.find((s) => s.key === key);
  if (!found) throw new Error(`unknown admin section: ${key}`);
  return found;
}

/** The `tab` param for a section: Today is the bare `/admin`. */
export function adminSectionParam(key: AdminSection): string | undefined {
  return key === "today" ? undefined : key;
}
