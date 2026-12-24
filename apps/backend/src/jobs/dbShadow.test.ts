import { beforeEach, describe, expect, it, vi } from "vitest";

const config = { databaseUrl: "active", databaseStandbyUrl: undefined as string | undefined };
vi.mock("../lib/config.js", () => ({ getConfig: () => config }));

const rowsFor = new Map<string, (query: string) => unknown[]>();
const ended: string[] = [];
const opened: string[] = [];
vi.mock("../db/client.js", () => ({
  connect: (url: string) => {
    opened.push(url);
    const unsafe = async (query: string, params?: unknown[]) =>
      params ? [{ n: params[0] }] : (rowsFor.get(url)?.(query) ?? []);
    return {
      unsafe,
      begin: async (_mode: string, callback: (tx: unknown) => unknown) => callback({ unsafe }),
      end: async () => {
        ended.push(url);
      },
    };
  },
}));

const { runDbShadowJob } = await import("./dbShadow.js");

describe("runDbShadowJob", () => {
  beforeEach(() => {
    config.databaseStandbyUrl = "standby";
    rowsFor.clear();
    ended.length = 0;
    opened.length = 0;
  });

  it("does nothing without a standby", async () => {
    config.databaseStandbyUrl = undefined;
    expect(await runDbShadowJob(false)).toEqual({ skipped: "no standby database configured" });
    expect(opened).toEqual([]);
  });

  it("never opens the active database for a connection check", async () => {
    expect(await runDbShadowJob(false)).toMatchObject({ ok: true });
    expect(opened).toEqual(["standby"]);
    expect(ended).toEqual(["standby"]);
  });

  it("names the reads that differ, without their rows", async () => {
    rowsFor.set("active", () => [{ title: "private" }]);
    rowsFor.set("standby", (q) => [{ title: q.includes("order by title, id") ? "x" : "private" }]);
    const result = await runDbShadowJob(true);
    expect(result).toMatchObject({ ok: false, differing: ["games_by_title"] });
    expect(JSON.stringify(result)).not.toContain("private");
    expect(ended.sort()).toEqual(["active", "standby"]);
  });
});
