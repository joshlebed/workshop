import { describe, expect, it } from "vitest";
import { adminHistory, adminLinkParents, type Params, pushesAdminScreen } from "./adminHistory";
import { ADMIN_GROUPS } from "./sections";

const list = { tab: "feedback", filter: "players", q: "score" };
const thread = { ...list, feedbackId: "1", match: "reply" };
const tasks = { ...thread, panel: "tasks" };

describe("native admin navigation", () => {
  it("keeps Today behind every menu section and direct preview", () => {
    for (const { sections } of ADMIN_GROUPS) {
      for (const { key } of sections) {
        if (key !== "today") expect(pushesAdminScreen({}, { tab: key })).toBe(true);
      }
    }
    expect(pushesAdminScreen({}, thread)).toBe(true);
    expect(pushesAdminScreen({ tab: "users" }, { tab: "messages", user: "1" })).toBe(true);
  });

  it("pushes a thread and each tool, including a list opened from a tool", () => {
    expect(pushesAdminScreen(list, thread)).toBe(true);
    for (const panel of ["details", "topics", "tasks"]) {
      expect(pushesAdminScreen(thread, { ...thread, panel })).toBe(true);
    }
    for (const panel of ["link", "create", "related"]) {
      expect(pushesAdminScreen(tasks, { ...tasks, panel })).toBe(true);
    }
    expect(pushesAdminScreen(tasks, { tab: "feedback", task: "task_demo" })).toBe(true);
    expect(pushesAdminScreen(list, { ...list, ids: "1,2", panel: "topics" })).toBe(true);
  });

  it("keeps Next, search, filters, table controls and ranges in place", () => {
    expect(pushesAdminScreen(thread, { ...list, feedbackId: "2" })).toBe(false);
    expect(pushesAdminScreen(list, { ...list, q: "new" })).toBe(false);
    expect(pushesAdminScreen(list, { tab: "feedback", filter: "closed" })).toBe(false);
    expect(pushesAdminScreen({ tab: "users" }, { tab: "users", view: "list", sort: "name" })).toBe(
      false,
    );
    expect(pushesAdminScreen({ tab: "overview" }, { tab: "overview", range: "90" })).toBe(false);
  });
});

const admin = (params?: Params) => ({ name: "admin/index", params });
const profile = { name: "profile" };

describe("admin exits", () => {
  it("finishes nested tools at their thread and closes the dashboard at the original profile", () => {
    const routes = [
      admin(),
      profile,
      admin(),
      admin(list),
      admin(thread),
      admin(tasks),
      admin({ ...tasks, panel: "link" }),
    ];
    expect(adminHistory(routes, 6)).toEqual({ start: 2, toolDepth: 2 });
  });

  it("stops at the current bulk list, even when opened from a tool", () => {
    const routes = [
      profile,
      admin(),
      admin(thread),
      admin(tasks),
      admin(list),
      admin({ ...list, panel: "tasks", ids: "1,2" }),
    ];
    expect(adminHistory(routes, 5)).toEqual({ start: 1, toolDepth: 1 });
  });

  it("falls back for links without a parent instead of popping a different screen", () => {
    expect(adminHistory([admin(tasks)], 0)).toEqual({ start: 0, toolDepth: 0 });
    expect(adminHistory([profile, admin(), admin(tasks)], 2)).toEqual({ start: 1, toolDepth: 0 });
  });
});

describe("direct admin links", () => {
  it("only inserts the missing levels for the linked destination", () => {
    expect(adminLinkParents({}, false)).toEqual([]);
    expect(adminLinkParents({ tab: "overview" }, false)).toEqual([{}]);
    expect(adminLinkParents(list, false)).toEqual([{}]);
    expect(adminLinkParents(thread, false)).toEqual([{}, list]);
    expect(adminLinkParents({ ...thread, panel: "details" }, false)).toEqual([{}, list, thread]);
    expect(adminLinkParents({ ...tasks, panel: "create" }, false)).toEqual([
      {},
      list,
      thread,
      tasks,
    ]);
  });

  it("gives bulk tools their own IDs and avoids a second inbox in a split view", () => {
    expect(adminLinkParents({ ...list, ids: "1,2", panel: "link" }, false)).toEqual([
      {},
      list,
      { ...list, ids: "1,2", panel: "tasks" },
    ]);
    expect(adminLinkParents(thread, true)).toEqual([{}]);
    expect(adminLinkParents(tasks, true)).toEqual([{}, thread]);
  });
});
