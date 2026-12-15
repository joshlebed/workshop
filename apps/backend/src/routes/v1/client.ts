import type { ClientReleaseResponse } from "@workshop/shared";
import {
  CLIENT_DIAGNOSTIC_KINDS,
  CLIENT_DIAGNOSTIC_MAX_COUNT,
  type ClientDiagnosticKind,
  WORKSHOP_CLIENTS,
} from "@workshop/shared/constants";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/client.js";
import { withDbRetry } from "../../db/retry.js";
import { crashReportBodySchema, logCrashReports } from "../../lib/clientCrashReports.js";
import { callerIpKey } from "../../lib/clientIp.js";
import { clientReleaseQuerySchema, readClientRelease } from "../../lib/clientReleases.js";
import { logger } from "../../lib/logger.js";
import { parseJsonBody } from "../../lib/request.js";
import { err, ok } from "../../lib/response.js";
import { rateLimit } from "../../middleware/rate-limit.js";

/**
 * Lightweight, unauthenticated client-bootstrap reads. Public on purpose: an
 * "Update required" screen has to reach a signed-out (or session-broken)
 * install too. No per-user state, so responses are publicly cacheable.
 */
export const clientRoutes = new Hono();

/**
 * The operator-set App Store update nudge for one (client, platform). All
 * nulls = no nudge. Read-only — the only writer is
 * `PUT /v1/admin/client-release` (operator, admin dashboard).
 */
clientRoutes.get("/release", async (c) => {
  const parsed = clientReleaseQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return err(c, "VALIDATION", "invalid query", parsed.error.flatten());
  const db = getDb();
  // Unauthenticated: this is the request's first DB touch (see db/retry.ts).
  const row = await withDbRetry(() =>
    readClientRelease(db, parsed.data.client, parsed.data.platform),
  );
  const body: ClientReleaseResponse = {
    latestVersion: row.latestVersion,
    minimumVersion: row.minimumVersion,
    storeUrl: row.storeUrl,
    message: row.message,
  };
  c.header("Cache-Control", "public, max-age=60");
  return ok(c, body);
});

/**
 * HighScore crash reports (lib/clientCrashReports.ts). Public for the same
 * reason as `/release`: the crash can come before sign-in. Log-only, capped
 * per caller IP; a refused or failed send stays on the device for next launch.
 */
clientRoutes.post(
  "/crash-report",
  rateLimit({ family: "v1.client.crashReport", limit: 20, windowSec: 3600, key: callerIpKey }),
  async (c) => {
    const parsed = await parseJsonBody(c, crashReportBodySchema);
    if (!parsed.ok) return parsed.response;
    logCrashReports(parsed.data);
    return ok(c, { ok: true });
  },
);

const diagnosticCount = z.number().int().min(0).max(CLIENT_DIAGNOSTIC_MAX_COUNT).optional();

// Only fixed values reach the log: enums, a dotted version or null, and counts.
// Unknown count keys from newer clients are stripped, not refused.
const diagnosticsBodySchema = z.object({
  client: z.enum(WORKSHOP_CLIENTS).nullable(),
  platform: z.enum(["ios", "android", "web"]),
  // Anything but a short dotted version is dropped to null, not refused.
  appVersion: z
    .string()
    .nullish()
    .catch(null)
    .transform((v) => (v && /^\d{1,4}(\.\d{1,4}){0,3}$/.test(v) ? v : null)),
  counts: z
    .object(
      Object.fromEntries(CLIENT_DIAGNOSTIC_KINDS.map((kind) => [kind, diagnosticCount])) as Record<
        ClientDiagnosticKind,
        typeof diagnosticCount
      >,
    )
    .refine((counts) => Object.values(counts).some((n) => (n ?? 0) > 0), "no counts"),
});

/**
 * Counter-only client diagnostics (packages/api-client/src/clientDiagnostics.ts).
 * Public and independent of auth, so a broken session can still report. One
 * `client diagnostics` info line per report; see docs/recovery-runbook.md.
 */
clientRoutes.post(
  "/diagnostics",
  rateLimit({ family: "v1.client.diagnostics", limit: 30, windowSec: 3600, key: callerIpKey }),
  async (c) => {
    const parsed = await parseJsonBody(c, diagnosticsBodySchema);
    if (!parsed.ok) return parsed.response;
    const { client, platform, appVersion, counts } = parsed.data;
    logger.info("client diagnostics", {
      kind: "client_diagnostics",
      client,
      platform,
      app_version: appVersion,
      ...Object.fromEntries(CLIENT_DIAGNOSTIC_KINDS.map((kind) => [kind, counts[kind] ?? 0])),
    });
    return ok(c, { ok: true });
  },
);
