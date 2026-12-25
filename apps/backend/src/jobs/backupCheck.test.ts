import { describe, expect, it, vi } from "vitest";
import { runBackupCheckJob } from "./backupCheck.js";

const now = Date.parse("2026-12-25T15:00:00Z");
const github = (runs: string[], status = 200) =>
  vi.fn(async () =>
    Response.json({ workflow_runs: runs.map((updated_at) => ({ updated_at })) }, { status }),
  ) as unknown as typeof fetch;

describe("runBackupCheckJob", () => {
  it("says nothing after a recent backup", async () => {
    const notify = vi.fn();
    const fetcher = github(["2026-12-25T09:00:00Z"]);
    expect(await runBackupCheckJob({ fetcher, notify, now })).toEqual({ ageHours: 6 });
    expect(notify).not.toHaveBeenCalled();
  });

  it("reports an old backup, or none", async () => {
    const notify = vi.fn();
    await runBackupCheckJob({ fetcher: github(["2026-12-25T01:30:00Z"]), notify, now });
    expect(notify.mock.calls[0]?.[0]).toContain("for 13 hours");
    await runBackupCheckJob({ fetcher: github([]), notify, now });
    expect(notify.mock.calls[1]?.[0]).toContain("succeeded yet");
  });

  it("fails rather than passing when GitHub can't answer", async () => {
    const notify = vi.fn();
    await expect(runBackupCheckJob({ fetcher: github([], 403), notify, now })).rejects.toThrow(
      "403",
    );
  });
});
