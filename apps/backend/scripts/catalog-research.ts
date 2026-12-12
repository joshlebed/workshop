/**
 * Catalog research — read-only. Everything the daily catalog audit task needs
 * to write a game's parser and formatter (docs/catalog-ops-runbook.md →
 * "Research a game"): stored code, how its scores were read, and the distinct
 * share texts players posted, unread and picked ones first.
 *
 *   DATABASE_URL="$(aws ssm get-parameter --name /workshop-prod/db/url \
 *     --with-decryption --query Parameter.Value --output text)" \
 *     pnpm --filter @workshop/backend run ops:catalog-research -- --game=qbdimes.io [--game=…] [--samples=15]
 *   … run ops:catalog-research -- --audit    # every candidate and every listed game that needs attention
 *
 * --game takes a uuid, registry key or normalized_url (repeatable, or comma-separated).
 * Prints JSON. No user ids or emails; `text` is real players' share text, so
 * keep it in the task transcript. Only `publicText` (links tokenized, @handles
 * dropped) may be committed as an example or quoted in a PR, after reading it.
 *
 * STRICTLY READ-ONLY: the session is opened with
 * `default_transaction_read_only = on`, so a stray write throws.
 */

import { sql } from "drizzle-orm";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required (pull it from SSM /workshop-prod/db/url).");
  process.exit(1);
}
process.env.STAGE ??= "local";
process.env.SESSION_SECRET ??= "catalog-research-read-only-session-secret-unused";

const { getDb } = await import("../src/db/client.js");
const { findResearchGames, researchGame } = await import("../src/lib/catalogResearch.js");
const { runCatalogAudit } = await import("../src/lib/catalogAudit.js");

const args = process.argv.slice(2);
const refs = args
  .filter((a) => a.startsWith("--game="))
  .flatMap((a) => a.slice("--game=".length).split(","))
  .map((r) => r.trim())
  .filter(Boolean);
const samples = Number(args.find((a) => a.startsWith("--samples="))?.split("=")[1] ?? 15);

await getDb().execute(sql`set default_transaction_read_only = on`);

if (args.includes("--audit")) {
  const report = await runCatalogAudit();
  refs.push(...report.candidates.map((c) => c.gameId), ...report.unhealthy.map((h) => h.gameId));
}
if (refs.length === 0) {
  console.error(
    "usage: ops:catalog-research -- --game=<id|key|url> [--game=…] | --audit [--samples=15]",
  );
  process.exit(1);
}

const { found, missing } = await findResearchGames([...new Set(refs)]);
const out = [];
for (const game of found) out.push(await researchGame(game, { samples }));
console.log(JSON.stringify({ games: out, missing }, null, 2));
process.exit(0);
