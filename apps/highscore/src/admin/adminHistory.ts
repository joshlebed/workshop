import { resolveAdminSection } from "./sections";

export type Params = Partial<
  Record<
    | "tab"
    | "user"
    | "view"
    | "range"
    | "player"
    | "day"
    | "sort"
    | "order"
    | "mode"
    | "models"
    | "feedbackId"
    | "filter"
    | "task"
    | "topic"
    | "work"
    | "match"
    | "panel"
    | "ids"
    | "q",
    string
  >
>;

// Only full-page transitions need an iOS swipe destination. Filters, sort,
// date ranges, and selections inside a pane edit the current screen.
export function pushesAdminScreen(current: Params, next: Params) {
  if (current.tab !== next.tab) return true;
  if (next.tab !== "feedback") return false;
  // Includes opening a tool from another tool and browsing its linked threads.
  if (current.panel !== next.panel) return true;
  return !current.feedbackId && !!next.feedbackId;
}

export const FEEDBACK_SPLIT_FROM = 740;

// A link can launch the app directly inside a tool. Reconstruct only the
// missing pages. The inbox keeps its query, the thread owns the match, and
// bulk IDs belong only to the tools.
export function adminLinkParents(params: Params, split: boolean): Params[] {
  const section = resolveAdminSection(params.tab);
  if (section === "today") return [];
  const parents: Params[] = [{}];
  if (section !== "feedback") return parents;

  const { panel, ids, work, feedbackId, match, ...list } = params;
  if (!split && feedbackId) parents.push(list);
  if (panel) {
    const thread = { ...list, feedbackId, match };
    parents.push(thread);
    if (panel === "link" || panel === "create" || (panel === "related" && work && feedbackId))
      parents.push({ ...thread, panel: "tasks", ids });
  }
  return parents;
}

type Entry = { name: string; params?: object };

// Only consider consecutive dashboard entries. A profile opened from inside
// Admin, for instance, is a real boundary even if there's another Admin below.
export function adminHistory(routes: readonly Entry[], index: number) {
  const name = routes[index]?.name;
  let start = index;
  while (start > 0 && routes[start - 1]?.name === name) start--;

  // Completing a task may close several forms. Stop at the thread or bulk
  // selection that opened them, never at an unrelated section or tool.
  let parent = index;
  while (parent > start) {
    const params = routes[parent - 1]?.params;
    if (!params || !("tab" in params) || params.tab !== "feedback") break;
    parent--;
    if (!("panel" in params && params.panel)) {
      return { start, toolDepth: index - parent };
    }
  }
  return { start, toolDepth: 0 };
}
