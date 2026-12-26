/**
 * Catalog ops audit — read-only. Prints the report the daily `catalog-audit`
 * Niteshift automation acts on (docs/catalog-ops-runbook.md): unlisted games
 * with players (+ suggested game type, content flag), listed games with
 * parser / formatter / conflict problems, stale catalog extras, and where our
 * listed games differ from Listdle's directory (three requests to listdle.com;
 * unreachable is a line in the report, not a failure).
 *
 *   DATABASE_URL="$(scripts/db-url.sh readonly)" \
 *     pnpm --filter @workshop/backend run ops:catalog-audit [--json] [--json-file=<path>] [--skip-listdle]
 *
 * `--json-file` also writes the JSON report, so one run gives both forms.
 */

import { writeFileSync } from "node:fs";
import { opsRead } from "../src/db/opsRead.js";
import { renderCatalogAuditMarkdown, runCatalogAudit } from "../src/lib/catalogAudit.js";
import { renderListdleMarkdown, runListdleComparison } from "../src/lib/listdle.js";

const report = await opsRead((db) => runCatalogAudit(new Date(), db));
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
