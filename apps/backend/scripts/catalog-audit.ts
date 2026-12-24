/**
 * Catalog ops audit — read-only. Prints the report the daily `catalog-audit`
 * Niteshift automation acts on (docs/catalog-ops-runbook.md): unlisted games
 * with players (+ suggested game type, content flag), listed games with
 * parser / formatter / conflict problems, stale catalog extras, and where our
 * listed games differ from Listdle's directory (three requests to listdle.com;
 * unreachable is a line in the report, not a failure).
 *
 *   DATABASE_URL="$(aws ssm get-parameter --name /workshop-prod/db/url \
 *     --with-decryption --query Parameter.Value --output text)" \
 *     pnpm --filter @workshop/backend run ops:catalog-audit [--json] [--json-file=<path>] [--skip-listdle]
 *
 * `--json-file` also writes the JSON report, so one run gives both forms.
 *
 * STRICTLY READ-ONLY: the session is opened with
 * `default_transaction_read_only = on`, so a stray write throws.
 */

import { writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required (pull it from SSM /workshop-prod/db/url).");
  process.exit(1);
}
process.env.STAGE ??= "local";
process.env.SESSION_SECRET ??= "catalog-audit-read-only-session-secret-unused";

const { getDb } = await import("../src/db/client.js");
const { renderCatalogAuditMarkdown, runCatalogAudit } = await import("../src/lib/catalogAudit.js");

const { renderListdleMarkdown, runListdleComparison } = await import("../src/lib/listdle.js");

const db = getDb();
await db.execute(sql`set default_transaction_read_only = on`);
const report = await runCatalogAudit();
const { listedGames, ...audit } = report;
const listdle = process.argv.includes("--skip-listdle")
  ? ({ status: "unavailable", reason: "skipped with --skip-listdle" } as const)
  : await runListdleComparison(listedGames);
const json = JSON.stringify({ ...audit, listdle }, null, 2);
const jsonFile = process.argv.find((a) => a.startsWith("--json-file="))?.split("=")[1];
if (jsonFile) writeFileSync(jsonFile, json);
if (process.argv.includes("--json")) {
  console.log(json);
} else {
  console.log(renderCatalogAuditMarkdown(report));
  console.log(renderListdleMarkdown(listdle));
}
process.exit(0);
