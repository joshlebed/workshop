import { handle, type LambdaEvent } from "@hono/aws-lambda";
import { buildApp } from "./app.js";
import { runBackupCheckJob } from "./jobs/backupCheck.js";
import { runDailyDigestJob } from "./jobs/dailyDigest.js";
import { runDbEgressJob } from "./jobs/dbEgress.js";
import { runDeviceRollupJob } from "./jobs/deviceRollups.js";
import { runDiscordHealthJob } from "./jobs/discordHealth.js";
import { runDiscordMergedJob } from "./jobs/discordMerged.js";
import { runNeonQuotaJob } from "./jobs/neonQuota.js";
import { runScheduledPlayReminders } from "./jobs/playReminders.js";
import { runRequestRollupJob } from "./jobs/requestRollups.js";
import { runJob } from "./jobs/runJob.js";
import { isSnsEvent, runVendorAlarmJob } from "./jobs/vendorAlarm.js";
import { warmGameCodeSandboxIfEnabled } from "./lib/gameCodeService.js";
import { logger } from "./lib/logger.js";
import { pruneExpiredRateLimits } from "./middleware/rate-limit.js";

const apiHandler = handle(buildApp());
let sandboxWarmupStarted = false;

const JOBS = [
  "play-reminders",
  "request-rollups",
  "discord-health",
  "discord-merged",
  "daily-digest",
  "neon-quota",
  "backup-check",
  "db-egress",
] as const;
type JobName = (typeof JOBS)[number];

interface JobEvent {
  job: JobName;
}

function jobOf(event: unknown): JobEvent["job"] | null {
  const job = typeof event === "object" && event !== null ? (event as { job?: unknown }).job : null;
  return JOBS.find((j) => j === job) ?? null;
}

export async function handler(
  event: LambdaEvent | JobEvent,
  context?: Parameters<typeof apiHandler>[1],
): Promise<unknown> {
  // CloudWatch alarms arrive through an SNS subscription (infra/vendor_alarms.tf).
  if (isSnsEvent(event)) return runVendorAlarmJob(event);
  switch (jobOf(event)) {
    case "play-reminders":
      return runJob("play-reminders", () => runScheduledPlayReminders());
    case "request-rollups":
      // Both wait on Logs Insights, so they run together to fit the Lambda
      // timeout. Each reports its own failure and neither stops the other.
      return Promise.all([
        runJob("request-rollups", async () => {
          // Housekeeping rides along with this job; it must not stop it.
          await pruneExpiredRateLimits()
            .then((removed) => {
              if (removed > 0) logger.info("pruned expired rate limits", { removed });
            })
            .catch((error) => logger.warn("rate limit prune failed", { error }));
          return runRequestRollupJob();
        }),
        runJob("device-rollups", () => runDeviceRollupJob()),
      ]);
    case "discord-health":
      return runJob("discord-health", () => runDiscordHealthJob());
    case "discord-merged":
      return runJob("discord-merged", () => runDiscordMergedJob());
    case "daily-digest":
      return runJob("daily-digest", () => runDailyDigestJob());
    case "neon-quota":
      return runJob("neon-quota", () => runNeonQuotaJob());
    case "backup-check":
      return runJob("backup-check", () => runBackupCheckJob());
    case "db-egress":
      return runJob("db-egress", () => runDbEgressJob());
    default:
      // Start QuickJS alongside auth/DB work on the first games request.
      // Starting it at module load competes with the first S3 read for CPU,
      // even in containers that only serve images or scheduled jobs.
      if (
        !sandboxWarmupStarted &&
        "rawPath" in event &&
        /^\/v1\/games(?:\/|$)/.test(event.rawPath)
      ) {
        sandboxWarmupStarted = true;
        warmGameCodeSandboxIfEnabled();
      }
      return apiHandler(event as LambdaEvent, context);
  }
}
