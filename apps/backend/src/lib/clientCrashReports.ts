// HighScore crash reports: `POST /v1/client/crash-report` (routes/v1/client.ts).
//
// Public and log-only. The app records a crash on the device as it happens and
// sends it then or on the next launch (apps/highscore/src/lib/crashReport), so a
// crash that comes before sign-in still reaches us. There is no user id and no
// token on purpose: a stale token would turn the report into a 401.
//
// Each report is one warn line, `client crash reported`, which pings
// #highscore-alerts through `ALERT_LOG_MESSAGES` (lib/logWatch.ts). The ping
// carries only `reason`, built here from server-checked values (kind, an
// OS version that is digits and dots, the request's app version); the error
// text stays in the log. Read them with
// `./scripts/logs.sh --since 1d --filter '"client crash reported"'`.

import {
  CLIENT_CRASH_KINDS,
  CLIENT_CRASH_LIMITS,
  type ClientCrashKind,
} from "@workshop/shared/constants";
import { z } from "zod";
import { logger } from "./logger.js";
import { requestOriginColumns } from "./requestContext.js";
import { withoutHidden } from "./untrustedText.js";

const CLIENT_CRASH_LOG_MESSAGE = "client crash reported";

// Too long is cut, never refused: a report is worth more than its tail.
const clipped = (max: number) =>
  z
    .string()
    .transform((value) => withoutHidden(value).slice(0, max))
    .nullish();

const crashReportSchema = z.object({
  kind: z.enum(CLIENT_CRASH_KINDS),
  occurredAt: z.string().max(40),
  name: clipped(CLIENT_CRASH_LIMITS.name),
  message: clipped(CLIENT_CRASH_LIMITS.message),
  stack: clipped(CLIENT_CRASH_LIMITS.stack),
  componentStack: clipped(CLIENT_CRASH_LIMITS.componentStack),
  // Anything but digits and dots is dropped, so it is safe in the ping.
  osVersion: z
    .string()
    .max(20)
    .nullish()
    .transform((value) => (value && /^[0-9.]+$/.test(value) ? value : null)),
  runtimeVersion: z.string().max(60).nullish(),
  updateId: z.string().max(80).nullish(),
  isEmbeddedLaunch: z.boolean().nullish(),
  consecutive: z.number().int().min(0).max(1000).nullish(),
});

export const crashReportBodySchema = z.object({
  reports: z.array(crashReportSchema).min(1).max(CLIENT_CRASH_LIMITS.batch),
});

export type CrashReportBody = z.infer<typeof crashReportBodySchema>;

/** The one-line summary the Discord ping shows: no user-written text. */
export function crashReason(
  kind: ClientCrashKind,
  osVersion: string | null | undefined,
  appVersion: string | null,
): string {
  const parts: string[] = [kind];
  if (osVersion) parts.push(`iOS ${osVersion}`);
  if (appVersion) parts.push(`app ${appVersion}`);
  return parts.join(" · ");
}

export function logCrashReports(body: CrashReportBody): void {
  const origin = requestOriginColumns();
  for (const report of body.reports) {
    logger.warn(CLIENT_CRASH_LOG_MESSAGE, {
      kind: "client_crash",
      reason: crashReason(report.kind, report.osVersion, origin.appVersion),
      crash_kind: report.kind,
      occurred_at: report.occurredAt,
      error_name: report.name ?? null,
      error_message: report.message ?? null,
      stack: report.stack ?? null,
      component_stack: report.componentStack ?? null,
      os_version: report.osVersion ?? null,
      runtime_version: report.runtimeVersion ?? null,
      update_id: report.updateId ?? null,
      is_embedded_launch: report.isEmbeddedLaunch ?? null,
      consecutive: report.consecutive ?? null,
      client: origin.client,
      platform: origin.platform,
      app_version: origin.appVersion,
    });
  }
}
