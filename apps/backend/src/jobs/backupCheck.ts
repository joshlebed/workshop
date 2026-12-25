// `{ "job": "backup-check" }` — twice a day. Says so in #workshop-admin when no database
// backup has succeeded for 12 hours. GitHub drops and delays scheduled runs, and a
// workflow that never starts can't report itself, so this looks from outside.
// Each backup leaves a `db-backup` artifact as its marker, read with one
// unauthenticated GitHub call (the repo is public).

import { z } from "zod";
import { notifyDiscord } from "../lib/discord.js";

const MARKER_URL =
  "https://api.github.com/repos/joshlebed/workshop/actions/artifacts?name=db-backup&per_page=1";
const MAX_AGE_HOURS = 12;

const markerSchema = z.object({ artifacts: z.array(z.object({ created_at: z.string() })) });

interface Deps {
  fetcher?: typeof fetch;
  notify?: (content: string) => Promise<void>;
  now?: number;
}

export async function runBackupCheckJob(deps: Deps = {}): Promise<{ ageHours: number | null }> {
  const notify =
    deps.notify ??
    ((content: string) => notifyDiscord(content, { kind: "db_backup_check", withClient: false }));

  const res = await (deps.fetcher ?? fetch)(MARKER_URL, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "workshop-backup-check" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`backup check: GitHub answered ${res.status}`);
  const [latest] = markerSchema.parse(await res.json()).artifacts;

  const age = latest
    ? ((deps.now ?? Date.now()) - Date.parse(latest.created_at)) / 3_600_000
    : null;
  if (age === null || age > MAX_AGE_HOURS) {
    await notify(
      `🔴 **No database backup has succeeded ${age === null ? "yet" : `for ${Math.floor(age)} hours`}.** Start one: https://github.com/joshlebed/workshop/actions/workflows/db-backup.yml`,
    );
  }
  return { ageHours: age === null ? null : Math.round(age * 10) / 10 };
}
